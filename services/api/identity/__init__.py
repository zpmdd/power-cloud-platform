"""电力云平台本机虚构账号与进程内会话。"""
import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic

from database import Database
from domain import check
from . import _accounts
from ._accounts import MENU_PAGE_IDS, create_account
from .lifecycle import AccountDirectory

__all__ = ["Identity", "create_account", "AccountDirectory", "MENU_PAGE_IDS"]

_LIFETIME = timedelta(hours=1)
_ZONE = timezone(timedelta(hours=8))
_BEARER = re.compile(r"Bearer +([A-Za-z0-9_-]{43})", re.ASCII | re.IGNORECASE)
_EXPIRED = "请重新登录"


@dataclass(frozen=True)
class _Session:
    username: str
    role: str
    stations: tuple
    actor_id: str
    version: int
    expires_at: datetime
    deadline: float
    access_version: object = None
    screen: bool = False

    def expired(self, now, elapsed):
        # 与返回的到期时间一致，并限制系统时钟回拨时的最长会话。
        return now >= self.expires_at or elapsed >= self.deadline

    def public(self):
        return dict(username=self.username, role=self.role, stations=list(self.stations),
                    actorId=self.actor_id, expiresAt=self.expires_at.isoformat())


def _key(token):
    return hashlib.sha256(token.encode("ascii")).digest()


class Identity:
    """一个服务进程共享同一实例。账号落库，会话仅保留在内存中。"""

    def __init__(self, config: Database):
        self._config = _accounts.prepare(config)
        self._lock = Lock()
        self._sessions = {}

    def login(self, body, *, restrict=None, screen=False):
        username, role, stations, actor_id, version, hidden = _accounts.authenticate(self._config, body)
        access_version = None
        if restrict:
            selected, access_version = restrict(actor_id, stations)
            stations = tuple(s for s in stations if s in selected)
        if screen:
            check(role == "manager" and stations, 403, "请使用有电站权限的管理者账号")
        token = secrets.token_urlsafe(32)
        with self._lock:
            now, elapsed = datetime.now(_ZONE), monotonic()
            for key, old in list(self._sessions.items()):
                if old.expired(now, elapsed):
                    del self._sessions[key]
            expires_at = now.replace(microsecond=0) + _LIFETIME
            session = _Session(username, role, stations, actor_id, version, expires_at,
                               elapsed + _LIFETIME.total_seconds(), access_version, screen)
            self._sessions[_key(token)] = session
        result = dict(session.public(), token=token)
        if hidden:
            result["hiddenPages"] = hidden
        return result

    def _session(self, authorization, *, screen, revoke=False):
        match = isinstance(authorization, str) and _BEARER.fullmatch(authorization)
        check(match, 401, _EXPIRED)
        key = _key(match.group(1))
        with self._lock:
            session = self._sessions.get(key)
            check(session and session.screen == screen, 401, _EXPIRED)
        # 其他进程也可变更账号。读库时不占用所有人的会话锁，读后再确认未被注销。
        current = _accounts.active_version(self._config, session.actor_id, session.version)
        with self._lock:
            check(self._sessions.get(key) is session, 401, _EXPIRED)
            valid = current and not session.expired(datetime.now(_ZONE), monotonic())
            if revoke or not valid:
                del self._sessions[key]
            check(valid, 401, _EXPIRED)
            return session

    def current(self, authorization, *, restrict=None, screen=False):
        session = self._session(authorization, screen=screen)
        if restrict:
            sites, version = restrict(session.actor_id, session.stations, session.access_version)
            if version != session.access_version or any(s not in sites for s in session.stations):
                self.logout(authorization, screen=screen)
                check(False, 401, "档案或部门访问范围已变化，请重新登录")
        return session.public()

    def logout(self, authorization, *, screen=False):
        self._session(authorization, revoke=True, screen=screen)
