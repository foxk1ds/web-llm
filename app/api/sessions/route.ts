import { NextResponse } from 'next/server';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Chats live on disk so they survive a new browser, a new port, or cleared site data.
const DATA_DIR = process.env.WEB_LLM_DATA_DIR ?? path.join(process.cwd(), 'data');
const FILE = path.join(DATA_DIR, 'sessions.json');

export async function GET() {
  const raw = await readFile(FILE, 'utf8').catch(() => null);
  if (raw === null) return NextResponse.json({ sessions: [] });
  try {
    const parsed = JSON.parse(raw) as unknown;
    return NextResponse.json({ sessions: Array.isArray(parsed) ? parsed : [] });
  } catch {
    return NextResponse.json({ error: 'sessions.json is corrupt' }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  let sessions: unknown;
  try {
    sessions = ((await req.json()) as { sessions?: unknown }).sessions;
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (!Array.isArray(sessions)) {
    return NextResponse.json({ error: '`sessions` must be an array.' }, { status: 400 });
  }

  await mkdir(DATA_DIR, { recursive: true });
  // Write then rename, so a crash mid-write never leaves a half file.
  const tmp = `${FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(sessions), 'utf8');
  await rename(tmp, FILE);
  return NextResponse.json({ ok: true });
}
