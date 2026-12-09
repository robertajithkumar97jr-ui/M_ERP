from fastapi import APIRouter
from app.api.external.v1.endpoints import staff, students, keys

gudbro_router = APIRouter()

gudbro_router.include_router(staff.router,    tags=["gudBro API · Staff"])
gudbro_router.include_router(students.router, tags=["gudBro API · Students"])
gudbro_router.include_router(keys.router,     tags=["gudBro API · Key Management"])
