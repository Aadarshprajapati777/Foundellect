FROM python:3.13-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY pyproject.toml .
COPY app app
RUN python -m pip install --no-cache-dir . && python -m pip check
COPY alembic.ini bootstrap.py ./
COPY alembic alembic
USER 10001:10001
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]

FROM runtime AS tests
USER root
RUN python -m pip install --no-cache-dir ".[test]"
USER 10001:10001
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "app/tests"]
