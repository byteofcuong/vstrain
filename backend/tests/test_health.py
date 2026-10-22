from sqlalchemy.exc import OperationalError

from app.db import get_session
from app.jobs import presence


def test_health_reports_ok_when_database_answers_and_a_worker_was_seen(client, session):
    presence.report(session, "all", "w1")
    presence.report(session, "ingest_sample", "w2")

    response = client.get("/api/health")

    assert response.status_code == 200
    body = response.json()
    assert (body["status"], body["db"]) == ("ok", "ok")


def test_health_reports_degraded_when_database_is_unreachable(client):
    class UnreachableDatabase:
        def execute(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, ConnectionRefusedError())

    client.app.dependency_overrides[get_session] = lambda: UnreachableDatabase()

    response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"status": "degraded", "db": "down"}
