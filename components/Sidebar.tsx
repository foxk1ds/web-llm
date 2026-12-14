'use client';

import { Plus, Settings, Trash2, X } from 'lucide-react';
import { formatRelativeTime } from '@/lib/format';
import type { ChatSession, ConnectionState } from '@/types';

interface SidebarProps {
  sessions: ChatSession[];
  activeId: string | null;
  streaming: boolean;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
  connection: ConnectionState;
  newChatShortcut: string;
  onOpenSettings: () => void;
  open: boolean;
  onClose: () => void;
}

export default function Sidebar({
  sessions,
  activeId,
  streaming,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  connection,
  newChatShortcut,
  onOpenSettings,
  open,
  onClose,
}: SidebarProps) {
  return (
    <>
      {open ? (
        <div
          role="presentation"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-ink/40 md:hidden"
        />
      ) : null}

      <aside
        aria-label="Chat history and settings"
        className={`fixed inset-y-0 left-0 z-50 flex w-[272px] shrink-0 flex-col border-r border-line bg-surface transition-transform duration-200 ease-out md:static md:z-auto md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand: a clay monogram and a serif wordmark. */}
        <div className="flex h-14 shrink-0 items-center gap-2.5 px-3 pl-4">
          <BrandMark />
          <p className="flex min-w-0 flex-1 items-baseline gap-2 truncate text-[15px] font-semibold tracking-tight text-ink">
            Web-LLM
            <span className="font-mono text-[10.5px] font-normal uppercase tracking-wider text-ink-muted">local</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="focus-ring rounded-md p-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink md:hidden"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-3 pb-3">
          <button
            type="button"
            onClick={onNewChat}
            className="focus-ring group flex w-full items-center gap-2.5 rounded-lg border border-line px-2 py-1.5 text-left text-sm font-medium text-ink transition-colors hover:bg-surface-hover"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-muted">
              <Plus className="h-4 w-4" aria-hidden />
            </span>
            <span className="flex-1">New chat</span>
            <kbd className="shrink-0 font-mono text-2xs text-ink-muted opacity-0 transition-opacity group-hover:opacity-100">
              {newChatShortcut}
            </kbd>
          </button>

        </div>

        {/* Conversation list, bucketed by recency so a long history stays scannable */}
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {sessions.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs leading-5 text-ink-muted">
              No conversations yet.
              <br />
              Chats are saved on this machine.
            </p>
          ) : (
            groupSessionsByDate(sessions).map((group) => (
              <div key={group.label}>
                <p className="px-2.5 pb-1.5 pt-4 text-2xs font-medium text-ink-muted">
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {group.sessions.map((session) => (
                    <ConversationRow
                      key={session.id}
                      session={session}
                      active={session.id === activeId}
                      streaming={streaming && session.id === activeId}
                      onSelect={() => onSelectSession(session.id)}
                      onDelete={() => onDeleteSession(session.id)}
                    />
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>

        {/* Footer: settings + connection */}
        <div className="flex shrink-0 items-center gap-2 border-t border-line/70 px-2 py-2">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-haspopup="dialog"
            className="focus-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
          >
            <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Settings</span>
          </button>
          <ConnectionLabel state={connection} />
        </div>
      </aside>
    </>
  );
}

function ConversationRow({
  session,
  active,
  streaming,
  onSelect,
  onDelete,
}: {
  session: ChatSession;
  active: boolean;
  streaming: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  return (
    <li>
      <div
        className={`group/row relative flex items-center rounded-lg transition-colors duration-150 ${
          active ? 'bg-surface-hover' : 'hover:bg-surface-hover/70'
        }`}
      >
        <button
          type="button"
          onClick={onSelect}
          aria-current={active ? 'true' : undefined}
          title={`${session.title} · ${formatRelativeTime(session.updatedAt)}`}
          className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-[7px] text-left"
        >
          <span
            className={`block min-w-0 flex-1 truncate text-[13.5px] ${
              active ? 'font-medium text-ink' : 'text-ink-secondary group-hover/row:text-ink'
            }`}
          >
            {session.title}
          </span>
          {streaming ? (
            <span
              className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
              aria-label="Generating"
            />
          ) : null}
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          aria-label={`Delete "${session.title}"`}
          title="Delete conversation"
          className="focus-ring mr-1 shrink-0 rounded-sm p-1.5 text-ink-muted opacity-0 transition-opacity duration-200 hover:bg-danger-soft hover:text-danger focus:opacity-100 group-hover/row:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </li>
  );
}

interface SessionGroup {
  label: string;
  sessions: ChatSession[];
}
function groupSessionsByDate(sessions: ChatSession[]): SessionGroup[] {
  const startOfDay = (daysAgo: number) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - daysAgo);
    return d.getTime();
  };

  const today = startOfDay(0);
  const yesterday = startOfDay(1);
  const weekAgo = startOfDay(7);

  const groups: SessionGroup[] = [
    { label: 'Today', sessions: [] },
    { label: 'Yesterday', sessions: [] },
    { label: 'Previous 7 days', sessions: [] },
    { label: 'Older', sessions: [] },
  ];

  for (const session of sessions) {
    const t = session.updatedAt;
    if (t >= today) groups[0].sessions.push(session);
    else if (t >= yesterday) groups[1].sessions.push(session);
    else if (t >= weekAgo) groups[2].sessions.push(session);
    else groups[3].sessions.push(session);
  }

  return groups.filter((group) => group.sessions.length > 0);
}

function ConnectionLabel({ state }: { state: ConnectionState }) {
  const config = {
    checking: {
      dot: 'bg-ink-muted',
      pulse: true,
      text: 'Checking…',
      tone: 'text-ink-muted',
    },
    online: {
      dot: 'bg-success',
      pulse: false,
      text: 'Ollama online',
      tone: 'text-ink-secondary',
    },
    offline: {
      dot: 'bg-danger',
      pulse: false,
      text: 'Ollama offline',
      tone: 'text-danger',
    },
  }[state];

  return (
    <span className="flex items-center gap-2 text-2xs font-medium">
      <span
        className={`h-2 w-2 rounded-full ${config.dot} ${
          config.pulse ? 'animate-pulse motion-reduce:animate-none' : ''
        }`}
        aria-hidden
      />
      <span className={config.tone}>{config.text}</span>
    </span>
  );
}

/** The app's own mark: a clay tile with a serif W. */
function BrandMark() {
  return (
    <span
      aria-hidden
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink font-mono text-[13px] font-bold leading-none text-canvas"
    >
      &gt;_
    </span>
  );
}
