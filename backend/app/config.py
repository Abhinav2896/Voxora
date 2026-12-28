from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND / ".env", extra="ignore", env_ignore_empty=True)

    app_name: str = "Voxora"
    app_env: Literal["development", "test", "production"] = "development"
    app_timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    frontend_origin: str = "http://localhost:3000"
    api_v1_prefix: str = "/api/v1"
    database_url: SecretStr = SecretStr("")
    migration_database_url: SecretStr = SecretStr("")
    mongodb_uri: SecretStr = SecretStr("")
    mongodb_database: str = "voxora"
    google_api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-3.5-flash-lite"
    sarvam_api_key: SecretStr = SecretStr("")
    sarvam_stt_model: str = "saaras:v4"
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = "shubh_enhi_ads"
    langsmith_api_key: SecretStr = SecretStr("")
    langsmith_endpoint: str = "https://api.smith.langchain.com"
    langsmith_project: str = "voxora-voice-agent"
    langsmith_tracing: bool = False
    ai_provider_mode: Literal["mock", "gemini"] = "mock"
    voice_provider_mode: Literal["mock", "sarvam"] = "mock"
    enable_live_provider_tests: bool = False
    embedding_model: str = "intfloat/multilingual-e5-small"
    sarvam_budget_inr: float = Field(100, gt=0)
    sarvam_stt_inr_per_minute: float | None = Field(None, gt=0)
    sarvam_tts_inr_per_1000_chars: float | None = Field(None, gt=0)
    sarvam_max_audio_seconds: int = Field(30, ge=1, le=30)
    provider_timeout_seconds: float = Field(15, gt=0, le=60)
    call_expiry_seconds: int = Field(900, ge=60)

    def database_dsn(self, migration: bool = False) -> str:
        raw = self.migration_database_url.get_secret_value() if migration else ""
        raw = raw or self.database_url.get_secret_value()
        if not raw:
            if self.app_env == "production":
                raise RuntimeError("DATABASE_URL is required")
            return f"sqlite+aiosqlite:///{(BACKEND / 'voxora.db').as_posix()}"
        return (
            raw.replace("postgres://", "postgresql+asyncpg://", 1)
            if raw.startswith("postgres://")
            else raw.replace("postgresql://", "postgresql+asyncpg://", 1)
        )
