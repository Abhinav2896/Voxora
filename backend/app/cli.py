import argparse
import asyncio

from .config import Settings
from .database import Database
from .rag import build_index
from .seed import seed
from .service import Calls


async def execute(settings, args):
    database = Database(settings)
    try:
        if args.command == "seed":
            if settings.app_env not in {"development", "test"}:
                raise SystemExit("Seed is available only in development or test.")
            print(
                "Seeded." if await seed(database, args.mode) else "Workspace already exists. No changes made."
            )
        else:
            if not settings.langsmith_tracing:
                raise SystemExit("Enable LangSmith and provide its API key to export the traces.")
            calls = Calls(database, settings)
            from .schemas import Answer, Keypad, Reply

            session = await calls.start(args.appointment_id, None)
            await calls.turn(session.id, Answer(kind="answer"))
            await calls.turn(session.id, Keypad(kind="keypad", value="1"))
            result = await calls.turn(
                session.id,
                Reply(
                    kind="message",
                    value="AC not cooling, near SBI Bank, same time",
                ),
            )
            calls.trace(
                session.id,
                "Voxora successful flow",
                {"completed": bool(result.call.decision), "phase": result.call.phase},
            )
            try:
                raise TimeoutError("Controlled provider timeout")
            except TimeoutError:
                calls.trace(
                    session.id, "Voxora controlled provider failure", {"stage": "extraction"}, error=True
                )
            print(f"Trace export requested for {session.id}. Check your private LangSmith project.")
    finally:
        await database.engine.dispose()


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    seeding = commands.add_parser("seed")
    seeding.add_argument("mode", choices=("fresh", "populated"))
    commands.add_parser("rag-index")
    trace = commands.add_parser("trace")
    trace.add_argument("appointment_id", default="APT-1001", nargs="?")
    args = parser.parse_args()
    settings = Settings()
    if args.command == "rag-index":
        build_index(settings)
    else:
        asyncio.run(execute(settings, args))


if __name__ == "__main__":
    main()
