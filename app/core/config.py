from functools import lru_cache
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Vespa Postgres POC"
    app_env: str = "development"
    log_level: str = "INFO"
    log_format: str = "pretty"  # pretty | json
    log_file: str | None = None
    log_buffer_size: int = 500

    postgres_user: str = "vespa_user"
    postgres_password: str = "vespa_password"
    postgres_db: str = "vespa_poc"
    postgres_host: str = "db"
    postgres_port: int = 5432
    database_url_override: str | None = None

    # Vespa engine settings
    vespa_url: str = "http://vespa:8080"
    vespa_config_url: str = "http://vespa:19071"
    vespa_namespace: str = "poc"
    vespa_document_type: str = "doc"
    vespa_email_type: str = "email"

    # Enron / ingestion settings
    enron_csv_path: str = "/data/enron/emails.csv"

    # Enterprise connector credentials (optional — enables live Graph/Laserfiche polling)
    ms_graph_tenant_id: str | None = None
    ms_graph_client_id: str | None = None
    ms_graph_client_secret: str | None = None
    laserfiche_base_url: str | None = None
    laserfiche_api_key: str | None = None

    # Agentic RAG LLM providers (optional — falls back to grounded extractive synthesis if unset)
    rag_llm_provider: str = "auto"  # auto | gemini | openai | ollama | extractive
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"
    ollama_base_url: str | None = None
    ollama_model: str = "llama3.2"
    ollama_num_ctx: int = 6144

    # LangGraph Agentic Planner, Explicit Query Embeddings & Cross-Encoder Reranking
    rag_agent_mode: str = "langgraph"  # langgraph | classic
    rag_max_tool_iterations: int = 3
    query_embedder_backend: str = "fastembed"  # fastembed | vespa
    query_embedder_model: str = "BAAI/bge-base-en-v1.5"
    vespa_vector_dimensions: int = 768
    reranker_enabled: bool = True
    reranker_model: str = "BAAI/bge-reranker-base"
    reranker_min_score: float = -5.5
    fastembed_cache_path: str = "/app/.cache/fastembed"

    @property
    def database_url(self) -> str:
        if self.database_url_override:
            return self.database_url_override
        user = quote_plus(self.postgres_user)
        password = quote_plus(self.postgres_password)
        return (
            f"postgresql+asyncpg://{user}:{password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
