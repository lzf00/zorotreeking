"""单进程聊天会话存储。

所有权与历史数据只属于内存中的同一个 SessionStore。默认实例的 sessions /
session_owners 会继续导出给旧入口与统计代码，避免拆分时出现两份状态。
"""

import hmac
from typing import Any, Dict, List


class SessionForbidden(PermissionError):
    """当前访客不拥有这个会话。"""


class SessionStore:
    def __init__(self) -> None:
        self.sessions: Dict[str, List[dict]] = {}
        self.session_owners: Dict[str, str] = {}

    def new_session(self, sid: str) -> str:
        self.sessions[sid] = []
        return sid

    def claim(self, sid: str, fingerprint: str) -> None:
        self.session_owners[sid] = fingerprint

    def set_pending(self, sid: str, pending: List[dict]) -> None:
        self.sessions[sid] = pending

    def can_access(self, sid: str, fingerprint: str) -> bool:
        owner = self.session_owners.get(sid)
        if owner is not None and not hmac.compare_digest(owner, fingerprint):
            return False
        # 旧的非空会话没有 owner 时必须拒绝认领，不能泄露历史。
        return not (owner is None and bool(self.sessions.get(sid)))

    def history(self, sid: str) -> List[dict]:
        return [
            message for message in self.sessions.get(sid, [])
            if message.get("role") in {"user", "assistant"}
        ]

    def clear(self, sid: str, fingerprint: str) -> bool:
        if sid not in self.sessions:
            return False
        owner = self.session_owners.get(sid)
        if owner is None or not hmac.compare_digest(owner, fingerprint):
            raise SessionForbidden("Session does not belong to this visitor")
        self.sessions.pop(sid, None)
        # 保留 owner tombstone，防止清空后其他访客复用同一 SID。
        # 隐私删除 data_delete 会单独删除 owner 与统计记录。
        return True

    def append_assistant(self, sid: str, pending: List[dict], message: Dict[str, Any]) -> bool:
        if not str(message.get("content") or "").strip():
            return False
        # clear 后不能回建会话；并发替换列表时也不能写入旧快照。
        if self.sessions.get(sid) is not pending:
            return False
        pending.append(message)
        return True


default_store = SessionStore()
sessions = default_store.sessions
session_owners = default_store.session_owners


def can_access_session(sid: str, fingerprint: str) -> bool:
    owner = session_owners.get(sid)
    if owner is not None and not hmac.compare_digest(owner, fingerprint):
        return False
    return not (owner is None and bool(sessions.get(sid)))


def get_session_history(sid: str) -> List[dict]:
    return [message for message in sessions.get(sid, []) if message.get("role") in {"user", "assistant"}]


def claim_session(sid: str, fingerprint: str) -> None:
    session_owners[sid] = fingerprint


def set_pending_session(sid: str, pending: List[dict]) -> None:
    sessions[sid] = pending


def append_assistant_message(sid: str, pending: List[dict], message: Dict[str, Any]) -> bool:
    if not str(message.get("content") or "").strip():
        return False
    if sessions.get(sid) is not pending:
        return False
    pending.append(message)
    return True


def create_session(sid: str) -> str:
    sessions[sid] = []
    return sid


def clear_session(sid: str, fingerprint: str) -> bool:
    if sid not in sessions:
        return False
    owner = session_owners.get(sid)
    if owner is None or not hmac.compare_digest(owner, fingerprint):
        raise PermissionError("Session does not belong to this visitor")
    sessions.pop(sid, None)
    return True
