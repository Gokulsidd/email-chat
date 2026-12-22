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

    # Security Group & Auth settings (POC uses mock user switcher; prod swaps to oidc)
    auth_mode: str = "mock"  # mock | oidc
    security_enforce_acls: bool = True

    # Switchable AI Task Management OS (demo-safe additive module; set False to disable completely)
    enable_task_management: bool = True

    # Enterprise connector credentials (optional — enables live Graph/Laserfiche polling)
    ms_graph_tenant_id: str | None = None
    ms_graph_client_id: str | None = None
    ms_graph_client_secret: str | None = None
    laserfiche_base_url: str | None = None
    laserfiche_api_key: str | None = None

    # Agentic RAG LLM providers (optional — falls back to grounded extractive synthesis if unset)
    rag_llm_provider: str = "auto"  # auto | groq | openai | ollama | gemini | extractive
    groq_api_key: str | None = None
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "openai/gpt-oss-120b"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"
    ollama_base_url: str | None = None
    ollama_model: str = "qwen2.5:7b"
    ollama_num_ctx: int = 6144

    def resolve_llm_target(self) -> tuple[str, str, str, str | None]:
        """Return (provider, model, base_url, api_key) with automatic Groq gsk_ routing."""
        pref = (self.rag_llm_provider or "auto").strip().lower()
        groq_key = (self.groq_api_key or "").strip()
        openai_key = (self.openai_api_key or "").strip()
        gemini_key = (self.gemini_api_key or "").strip()
        ollama_url = (self.ollama_base_url or "").strip()

        def _groq_tuple() -> tuple[str, str, str, str] | None:
            if groq_key:
                return ("groq", self.groq_model, self.groq_base_url.rstrip("/"), groq_key)
            if openai_key.startswith("gsk_"):
                base = self.openai_base_url.rstrip("/")
                if not base or "api.openai.com" in base:
                    base = self.groq_base_url.rstrip("/")
                return ("groq", self.openai_model or self.groq_model, base, openai_key)
            return None

        if pref == "extractive":
            return ("extractive", "deterministic", "", None)

        if pref == "groq":
            resolved = _groq_tuple()
            if resolved:
                return resolved
            if openai_key:
                return ("groq", self.openai_model or self.groq_model, self.groq_base_url.rstrip("/"), openai_key)
            return ("extractive", "deterministic", "", None)

        if pref == "openai" and openai_key:
            if openai_key.startswith("gsk_"):
                resolved = _groq_tuple()
                if resolved:
                    return resolved
            return ("openai", self.openai_model, self.openai_base_url.rstrip("/"), openai_key)

        if pref == "ollama" and ollama_url:
            return ("ollama", self.ollama_model or "qwen2.5:7b", ollama_url.rstrip("/"), None)

        if pref == "gemini" and gemini_key:
            return ("gemini", self.gemini_model, "", gemini_key)

        # Auto priority: explicit Groq -> OpenAI -> Ollama -> Gemini
        if pref == "auto":
            resolved = _groq_tuple()
            if resolved:
                return resolved
            if openai_key:
                return ("openai", self.openai_model, self.openai_base_url.rstrip("/"), openai_key)
            if ollama_url:
                return ("ollama", self.ollama_model or "qwen2.5:7b", ollama_url.rstrip("/"), None)
            if gemini_key:
                return ("gemini", self.gemini_model, "", gemini_key)

        return ("extractive", "deterministic", "", None)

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
