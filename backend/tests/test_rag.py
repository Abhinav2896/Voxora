import os

import pytest

from app.config import Settings
from app.rag import Search


@pytest.mark.skipif(not os.getenv("VOXORA_TEST_RAG"), reason="Run the local FAISS index build first")
async def test_multilingual_faiss():
    search = Search(Settings(ai_provider_mode="gemini"))
    for question in (
        "What is the inspection fee?",
        "निरीक्षण शुल्क कितना है?",
        "Inspection ka charge kitna hai?",
    ):
        results = await search.retrieve(question)
        assert results and results[0].id == "pricing-0", (question, results)
    assert not await search.retrieve("Who won the cricket world cup?")
