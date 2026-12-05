// Types for src/*.js. Apps Script files share one global scope, so
// these are global too. Nothing here is pushed: clasp pushes src/ only.

/**
 * The part of the Gmail advanced service a mail query uses: reading.
 * (@types/google-apps-script has no types for advanced services.)
 */
interface GmailReader {
  Users: {
    Threads: {
      list(
        userId: 'me',
        opts: { q: string; maxResults: number },
      ): { threads?: { id: string }[]; nextPageToken?: string };
      get(
        userId: 'me',
        id: string,
        opts: { format: 'metadata'; metadataHeaders: string[] },
      ): GmailThread;
    };
    Messages: { get(userId: 'me', id: string, opts: { format: 'raw' }): GmailMessage };
  };
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailMessage {
  id: string;
  threadId?: string;
  payload?: { headers?: GmailHeader[] };
  /** with format: 'raw'; the advanced service gives bytes */
  raw?: string | number[];
}

interface GmailThread {
  id: string;
  messages: GmailMessage[];
}

/**
 * The Webkeys sheet: the capability table, one row per webkey. A
 * Spreadsheet.Sheet is one; its getValues() says any[][], but a cell
 * could hold anything, so: unknown.
 */
interface WebkeysSheet {
  getDataRange(): { getValues(): unknown[][] };
  getRange(row: number, column: number): { setValue(value: string | Date): unknown };
}

/** The Gmail advanced service, as appsscript.json enables it: only what we read. */
declare const Gmail: GmailReader;

/** The Log sheet: a row per calendar write. */
interface LogSheet {
  appendRow(row: unknown[]): unknown;
}

/** A sheet the web app adds rows to and marks: Invitations, Sessions. */
interface RowsSheet extends WebkeysSheet, LogSheet {}

/** An event's start or end: date for all-day events, dateTime otherwise. */
interface CalendarEventTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

/** The part of a Calendar v3 event we use. */
interface CalendarEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start: CalendarEventTime;
  end: CalendarEventTime;
  recurringEventId?: string;
  recurrence?: string[];
}

/**
 * The Calendar advanced service, as a calendar grant uses it: one
 * calendar's events, by the id recorded when its row got its id.
 */
interface CalendarEditor {
  Events: {
    list(
      calendarId: string,
      opts: {
        timeMin: string;
        timeMax: string;
        singleEvents: true;
        orderBy: 'startTime';
        maxResults: number;
        q?: string;
      },
    ): { items?: CalendarEvent[]; nextPageToken?: string };
    get(calendarId: string, eventId: string): CalendarEvent;
    patch(resource: Partial<CalendarEvent>, calendarId: string, eventId: string): CalendarEvent;
  };
}

/** The Calendar advanced service, as setup uses it: listing calendars. */
interface CalendarLister {
  CalendarList: {
    list(opts: { pageToken?: string }): {
      items?: { id: string; summary?: string; summaryOverride?: string }[];
      nextPageToken?: string;
    };
  };
}

/** The Calendar advanced service, as appsscript.json enables it. */
declare const Calendar: CalendarEditor & CalendarLister;
