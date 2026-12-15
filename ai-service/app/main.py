"""ai-service — FastAPI chạy các mô hình tự dựng của SEMS. Chỉ server Node gọi (header X-AI-Token).

Chạy: uvicorn app.main:app --port 8000   (trong thư mục ai-service/)
Hợp đồng HTTP: docs/API_CONTRACT.md, mục "ai-service".
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from . import config, models
from .search import INDEX


@asynccontextmanager
async def lifespan(_app: FastAPI):
    INDEX.load()  # nạp lại kho tìm kiếm đã lưu ở data/index (nếu có)
    yield


app = FastAPI(title="SEMS ai-service", version="0.1.0", lifespan=lifespan)


def require_token(x_ai_token: str | None = Header(default=None)) -> None:
    if config.AI_SERVICE_TOKEN and x_ai_token != config.AI_SERVICE_TOKEN:
        raise HTTPException(status_code=401, detail="Sai hoặc thiếu X-AI-Token")


# ----------------------------------------------------------------------------- schemas
class EmbedIn(BaseModel):
    texts: list[str] = Field(max_length=256)
    kind: Literal["query", "passage"] = "passage"


class RerankIn(BaseModel):
    query: str = Field(max_length=1000)
    passages: list[str] = Field(max_length=100)


class SearchDoc(BaseModel):
    id: str  # "event:12", "video:3", "speaker:7"
    type: Literal["event", "video", "speaker"]
    title: str
    text: str = ""
    meta: dict = {}


class IndexIn(BaseModel):
    documents: list[SearchDoc]


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=300)
    types: list[Literal["event", "video", "speaker"]] | None = None
    top_k: int = Field(default=10, ge=1, le=50)
    mode: Literal["bm25", "dense", "hybrid", "hybrid_rerank"] = "hybrid_rerank"


class PosterIn(BaseModel):
    prompt: str = Field(min_length=3, max_length=1000)
    negative_prompt: str | None = Field(default=None, max_length=500)
    n: int = Field(default=4, ge=1, le=4)
    width: int = Field(default=1024, ge=512, le=1344)
    height: int = Field(default=576, ge=512, le=1344)
    seed: int | None = None


class SentimentIn(BaseModel):
    texts: list[str] = Field(max_length=128)


# ----------------------------------------------------------------------------- routes
@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "indexed": len(INDEX.docs),
        "embed_model": config.EMBED_MODEL if config.EMBED_BACKEND != "hash" else "hash (giả lập)",
        "rerank_model": config.RERANK_MODEL if config.RERANK_ENABLED else None,
        "image_backend": config.IMAGE_BACKEND,
        "sentiment_model": config.SENTIMENT_MODEL if config.SENTIMENT_BACKEND != "keyword" else "keyword (giả lập)",
    }


@app.post("/embed", dependencies=[Depends(require_token)])
def embed(body: EmbedIn) -> dict:
    vectors = models.embed(body.texts, kind=body.kind)
    return {"model": config.EMBED_MODEL, "vectors": vectors.round(6).tolist()}


@app.post("/rerank", dependencies=[Depends(require_token)])
def rerank(body: RerankIn) -> dict:
    return {"model": config.RERANK_MODEL, "scores": models.rerank(body.query, body.passages)}


@app.post("/search/index", dependencies=[Depends(require_token)])
def search_index(body: IndexIn) -> dict:
    count = INDEX.build([d.model_dump() for d in body.documents])
    return {"indexed": count}


@app.post("/search", dependencies=[Depends(require_token)])
def search(body: SearchIn) -> dict:
    results = INDEX.search(body.query, body.types, body.top_k, body.mode)
    return {"mode": body.mode, "results": results}


@app.post("/generate/poster", dependencies=[Depends(require_token)])
def generate_poster(body: PosterIn) -> dict:
    try:
        urls = models.generate_posters(body.prompt, body.negative_prompt, body.n, body.width, body.height, body.seed)
    except RuntimeError as err:
        raise HTTPException(status_code=503, detail=str(err)) from err
    return {"model": config.IMAGE_MODEL, "images": [{"data_url": u} for u in urls]}


@app.post("/sentiment", dependencies=[Depends(require_token)])
def sentiment(body: SentimentIn) -> dict:
    model = "keyword (giả lập)" if config.SENTIMENT_BACKEND == "keyword" else config.SENTIMENT_MODEL
    return {"model": model, "results": models.sentiment(body.texts)}
