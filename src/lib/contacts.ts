import { io } from "next/cache";
import { query } from "@/lib/db";
import { DAYS_ERROR, DEFAULT_DAYS, isValidDays } from "@/lib/follow-up-days";
import type { Contact } from "@/types/contact";

// Row shape as returned by Postgres (snake_case). Private to this module.
type ContactRow = {
  id: string; // uuid comes back from pg as a string
  name: string;
  company: string | null;
  notes: string;
  last_contacted: string | null; // cast to text in SQL, e.g. "2026-10-15"
  email: string | null;
  phone: string | null;
};

// Columns returned to the app, in the same shape as ContactRow.
// last_contacted::text avoids pg turning a date into a JS Date at local
// midnight, which can shift the day when converted back to a string.
const CONTACT_COLUMNS =
  "id, name, company, notes, last_contacted::text AS last_contacted, email, phone";

// Input to create or update a contact, already cleaned by the caller.
// null means "empty": nullable columns store NULL, notes uses its DEFAULT.
export type ContactInput = {
  name: string;
  company: string | null;
  email: string | null; // already trimmed and lowercase
  phone: string | null;
  lastContacted: string | null; // "YYYY-MM-DD"
  notes: string | null;
};

// Thrown when the email is already used by another contact.
export class DuplicateEmailError extends Error {
  constructor() {
    super("This email is already in use.");
    this.name = "DuplicateEmailError";
  }
}

// Postgres error 23505 = unique_violation; pg also reports which constraint failed.
function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === constraint
  );
}

function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    notes: row.notes,
    lastContacted: row.last_contacted,
    email: row.email,
    phone: row.phone,
  };
}

const MAX_SEARCH_LENGTH = 100;

// Characters with a special meaning in a regular expression.
const REGEX_SPECIAL_CHARS = /[.*+?^${}()|[\]\\]/g;

// Builds the regex for "a word starts with the search", or null for no search.
// - Escaping: a backslash before each special character makes the regex treat
//   it literally, so "(" or ".*" can't break or widen the search.
// - \m is "start of a word" in Postgres regex; ~* makes it case-insensitive.
function toWordStartPattern(search: string | undefined): string | null {
  const text = search?.trim().slice(0, MAX_SEARCH_LENGTH) ?? "";
  if (text === "") return null;
  return "\\m" + text.replace(REGEX_SPECIAL_CHARS, "\\$&");
}

// The only way to read contacts. With a search, returns contacts whose name
// or company has a word starting with it (case-insensitive).
export async function getContacts(search?: string): Promise<Contact[]> {
  // Request-time I/O: keep this out of the prerendered static shell,
  // so edits in the database show up on reload.
  await io();

  try {
    // One fixed SQL text: the pattern travels as $1 (never pasted into the SQL).
    // $1 IS NULL means "no search", so every contact is returned.
    const rows = await query<ContactRow>(
      `SELECT ${CONTACT_COLUMNS}
       FROM contacts
       WHERE $1::text IS NULL OR name ~* $1 OR company ~* $1
       ORDER BY name`,
      [toWordStartPattern(search)],
    );
    return rows.map(toContact);
  } catch (error) {
    throw new Error(
      "Failed to load contacts from the database. Check that it is reachable and that DATABASE_URL is set.",
      { cause: error },
    );
  }
}

// Contacts due for a follow-up: never contacted, or last contacted `days` or
// more days ago. Order: never contacted first, then the oldest contact first.
// `limit` (optional) keeps only the first N, i.e. the most urgent.
// "Today" is the database's CURRENT_DATE (its time zone, UTC on Supabase).
export async function getContactsToFollowUp({
  days = DEFAULT_DAYS,
  limit,
}: { days?: number; limit?: number } = {}): Promise<Contact[]> {
  // Callers check input first, but the AI agent will pass values too: refuse bad ones here.
  if (!isValidDays(days)) {
    throw new RangeError(DAYS_ERROR);
  }
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) {
    throw new RangeError("The limit must be a whole number from 1.");
  }

  // The result depends on today's date: keep it out of the static shell.
  await io();

  try {
    // CURRENT_DATE - $1::int is a date ($1 days ago). LIMIT NULL means "no limit".
    // The date is a fixed day, so ordering by name breaks ties predictably.
    const rows = await query<ContactRow>(
      `SELECT ${CONTACT_COLUMNS}
       FROM contacts
       WHERE last_contacted IS NULL OR last_contacted <= CURRENT_DATE - $1::int
       ORDER BY last_contacted ASC NULLS FIRST, name
       LIMIT $2`,
      [days, limit ?? null],
    );
    return rows.map(toContact);
  } catch (error) {
    throw new Error(
      "Failed to load contacts from the database. Check that it is reachable and that DATABASE_URL is set.",
      { cause: error },
    );
  }
}

// Every value goes in as a $n parameter. The only text chosen by code is the
// keyword DEFAULT for empty notes (the column is NOT NULL DEFAULT '').
// Returns the SQL to use for notes: "DEFAULT" or the next "$n".
function notesSql(params: unknown[], notes: string | null): string {
  if (notes === null) return "DEFAULT";
  params.push(notes);
  return `$${params.length}`;
}

// Turns a duplicate-email error from Postgres into DuplicateEmailError.
function toAppError(error: unknown): unknown {
  return isUniqueViolation(error, "contacts_email_key") ? new DuplicateEmailError() : error;
}

export async function createContact(input: ContactInput): Promise<Contact> {
  const params: unknown[] = [
    input.name,
    input.company,
    input.email,
    input.phone,
    input.lastContacted,
  ];
  const notesValue = notesSql(params, input.notes);

  try {
    const rows = await query<ContactRow>(
      `INSERT INTO contacts (name, company, email, phone, last_contacted, notes)
       VALUES ($1, $2, $3, $4, $5, ${notesValue})
       RETURNING ${CONTACT_COLUMNS}`,
      params,
    );
    return toContact(rows[0]);
  } catch (error) {
    throw toAppError(error);
  }
}

// Returns the updated contact, or null if no contact had that id.
export async function updateContact(id: string, input: ContactInput): Promise<Contact | null> {
  const params: unknown[] = [
    id,
    input.name,
    input.company,
    input.email,
    input.phone,
    input.lastContacted,
  ];
  const notesValue = notesSql(params, input.notes);

  try {
    const rows = await query<ContactRow>(
      `UPDATE contacts
       SET name = $2, company = $3, email = $4, phone = $5, last_contacted = $6,
           notes = ${notesValue}
       WHERE id = $1
       RETURNING ${CONTACT_COLUMNS}`,
      params,
    );
    return rows.length > 0 ? toContact(rows[0]) : null;
  } catch (error) {
    throw toAppError(error);
  }
}

// One contact by id, or null if it doesn't exist.
export async function getContact(id: string): Promise<Contact | null> {
  const rows = await query<ContactRow>(
    `SELECT ${CONTACT_COLUMNS} FROM contacts WHERE id = $1`,
    [id],
  );
  return rows.length > 0 ? toContact(rows[0]) : null;
}

// Returns true if a contact was deleted, false if no contact had that id.
export async function deleteContact(id: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    "DELETE FROM contacts WHERE id = $1 RETURNING id",
    [id],
  );
  return rows.length > 0;
}
