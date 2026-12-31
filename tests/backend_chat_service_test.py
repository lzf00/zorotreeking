"""Second-batch chat session/service/route boundary tests.

Only in-memory fakes are used: no .env, database, provider, or network access.
"""

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
AI_AGENT = ROOT / "ops" / "ai-agent"
sys.path.insert(0, str(AI_AGENT))


class SessionStoreTest(unittest.TestCase):
    def test_owner_history_and_clear_are_isolated(self):
        from chat.session_store import SessionForbidden, SessionStore

        store = SessionStore()
        self.assertEqual(store.new_session("session-a"), "session-a")
        store.claim("session-a", "owner-a")
        pending = [
            {"role": "system", "content": "server-only"},
            {"role": "user", "content": "private question"},
        ]
        store.set_pending("session-a", pending)

        self.assertTrue(store.can_access("session-a", "owner-a"))
        self.assertFalse(store.can_access("session-a", "owner-b"))
        self.assertEqual(store.history("session-a"), [pending[1]])
        with self.assertRaises(SessionForbidden):
            store.clear("session-a", "owner-b")
        self.assertEqual(store.history("session-a"), [pending[1]])
        self.assertTrue(store.clear("session-a", "owner-a"))
        self.assertFalse(store.can_access("session-a", "owner-b"))
        self.assertFalse(store.clear("missing", "owner-a"))

    def test_clear_race_never_recreates_a_pending_history(self):
        from chat.session_store import SessionStore

        store = SessionStore()
        store.new_session("session-a")
        store.claim("session-a", "owner-a")
        pending = [{"role": "user", "content": "question"}]
        store.set_pending("session-a", pending)
        self.assertTrue(store.clear("session-a", "owner-a"))
        appended = store.append_assistant(
            "session-a", pending, {"role": "assistant", "content": "late answer"},
        )
        self.assertFalse(appended)
        self.assertNotIn("session-a", store.sessions)


if __name__ == "__main__":
    unittest.main(verbosity=2)
