import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { getContactsToFollowUp } from "@/lib/contacts";
import { DAYS_ERROR, DEFAULT_DAYS, MAX_DAYS, MIN_DAYS, parseDays } from "@/lib/follow-up-days";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

// GET form: submitting navigates to /follow-ups?days=<n>, so the value lives in
// the URL like the contact search. min/max/step are browser hints only:
// the server checks the value again with parseDays.
function DaysForm({ daysText }: { daysText: string }) {
  return (
    <Form action="/follow-ups">
      <label htmlFor="follow-up-days">Not contacted in the last (days)</label>
      <br />
      {/* key: defaultValue only applies on mount, so remount when the URL changes. */}
      <input
        key={daysText}
        id="follow-up-days"
        name="days"
        type="number"
        min={MIN_DAYS}
        max={MAX_DAYS}
        step={1}
        required
        defaultValue={daysText}
      />{" "}
      <button type="submit">Show contacts</button>
    </Form>
  );
}

// Reads the URL at request time, so it must stay inside <Suspense>.
async function FollowUps({ searchParams }: { searchParams: SearchParams }) {
  const value = (await searchParams).days;
  // ?days=a&days=b gives an array: use the first value. Missing → the default.
  const daysText = (Array.isArray(value) ? value[0] : value)?.trim() ?? String(DEFAULT_DAYS);
  const days = parseDays(daysText);

  return (
    <>
      <DaysForm daysText={daysText} />
      {days === null ? (
        <p role="alert">{DAYS_ERROR}</p>
      ) : (
        // key={days}: a new number is a new boundary, so "Loading…" shows
        // instead of the old list while the new results load.
        <Suspense key={days} fallback={<p>Loading contacts…</p>}>
          <FollowUpList days={days} />
        </Suspense>
      )}
    </>
  );
}

async function FollowUpList({ days }: { days: number }) {
  const contacts = await getContactsToFollowUp({ days });

  if (contacts.length === 0) {
    return (
      <p>
        All caught up: everyone was contacted less than {days} {days === 1 ? "day" : "days"} ago.
      </p>
    );
  }

  return (
    <ul>
      {contacts.map((contact) => (
        <li key={contact.id}>
          <strong>{contact.name}</strong> {contact.company ? <>— {contact.company}</> : null}
          <br />
          {contact.lastContacted ? `Last contacted: ${contact.lastContacted}` : "Never contacted"}
        </li>
      ))}
    </ul>
  );
}

export default function FollowUpsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main>
      <h1>Follow-ups</h1>
      <p>
        <Link href="/">Back to contacts</Link>
      </p>
      <p>Contacts never contacted come first, then the longest without contact.</p>
      <Suspense fallback={<p>Loading…</p>}>
        <FollowUps searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
