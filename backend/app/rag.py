import asyncio
import json
import re

from langchain_core.documents import Document

from .config import BACKEND, ROOT, Settings
from .schemas import Reference

INDEX = BACKEND / ".rag"


def documents() -> list[Document]:
    chunks = []
    for path in sorted((ROOT / "data" / "knowledge_base").glob("*.md")):
        for index, section in enumerate(re.split(r"^## ", path.read_text(encoding="utf-8"), flags=re.M)[1:]):
            title, body = section.strip().split("\n", 1)
            chunks.append(
                Document(
                    page_content=body.strip(),
                    metadata={"id": f"{path.stem}-{index}", "title": title, "source": path.name},
                )
            )
    return chunks


def reference(doc: Document) -> Reference:
    return Reference(id=doc.metadata["id"], title=doc.metadata["title"], excerpt=doc.page_content)


def encoder(model: str, local_only: bool = False):
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer(model, device="cpu", local_files_only=local_only)


def build_index(settings: Settings) -> None:
    import faiss

    docs = documents()
    vectors = encoder(settings.embedding_model).encode(
        ["passage: " + d.page_content for d in docs],
        normalize_embeddings=True,
        convert_to_numpy=True,
    )
    index = faiss.IndexFlatIP(vectors.shape[1])
    index.add(vectors)
    INDEX.mkdir(exist_ok=True)
    faiss.write_index(index, str(INDEX / "knowledge.faiss"))
    (INDEX / "documents.json").write_text(
        json.dumps(
            {
                "model": settings.embedding_model,
                "documents": [d.model_dump() for d in docs],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )


class Search:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.docs = documents()
        self._resources = None
        self._lock = asyncio.Lock()

    def _load(self):
        import faiss

        manifest = json.loads((INDEX / "documents.json").read_text(encoding="utf-8"))
        docs = [Document.model_validate(value) for value in manifest["documents"]]
        if manifest["model"] != self.settings.embedding_model or docs != self.docs:
            raise RuntimeError("Rebuild the knowledge index")
        index = faiss.read_index(str(INDEX / "knowledge.faiss"))
        if index.ntotal != len(docs):
            raise RuntimeError("Invalid knowledge index")
        return encoder(self.settings.embedding_model, local_only=True), index

    async def retrieve(self, question: str) -> list[Reference]:
        if self.settings.ai_provider_mode == "mock":
            # Offline demonstration substitute. Live Gemini mode always uses FAISS.
            topics = {
                "pricing-0": r"cost|price|charge|fee|कीमत|खर्च|कितना|kitna|paise|daam",
                "faq-0": r"hours|locations?|cities|समय|शहर|timing|kah[a-z]* service",
                "faq-1": r"appliances|उपकरण|kaun.?se appliance",
                "faq-2": r"prepare|landmark|policy|तैयारी",
                "faq-3": r"parts|warranty|वारंटी|पुर्ज",
                "faq-4": r"payment|pay|cash|upi|भुगतान|paisa kaise",
            }
            return [reference(d) for d in self.docs if re.search(topics[d.metadata["id"]], question.lower())][
                :2
            ]
        async with self._lock:
            if self._resources is None:
                self._resources = await asyncio.to_thread(self._load)
            model, index = self._resources
            vector = await asyncio.to_thread(
                model.encode,
                ["query: " + question],
                normalize_embeddings=True,
                convert_to_numpy=True,
            )
            scores, ids = index.search(vector, min(3, len(self.docs)))
        return [reference(self.docs[i]) for score, i in zip(scores[0], ids[0]) if i >= 0 and score >= 0.72]
