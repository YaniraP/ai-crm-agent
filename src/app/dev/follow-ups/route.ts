// TEMPORARY check for milestone 1, deleted in milestone 2 (when the dashboard exists).
// GET /dev/follow-ups?days=14&limit=2 → the contacts as JSON.
import type { NextRequest } from "next/server";
import { getContactsToFollowUp } from "@/lib/contacts";
import { DAYS_ERROR, DEFAULT_DAYS, parseDays } from "@/lib/follow-up-days";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const daysText = params.get("days");
  const limitText = params.get("limit");

  const days = daysText === null ? DEFAULT_DAYS : parseDays(daysText);
  if (days === null) {
    return Response.json({ error: DAYS_ERROR }, { status: 400 });
  }

  const limit = limitText === null ? undefined : Number(limitText);
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) {
    return Response.json({ error: "The limit must be a whole number from 1." }, { status: 400 });
  }

  const contacts = await getContactsToFollowUp({ days, limit });
  return Response.json({
    days,
    limit: limit ?? null,
    count: contacts.length,
    contacts: contacts.map((c) => ({ name: c.name, lastContacted: c.lastContacted })),
  });
}
