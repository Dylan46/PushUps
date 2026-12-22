// ─────────────────────────────────────────────────────────────
//  100K Club config
//
//  Leave SUPABASE_URL / SUPABASE_ANON_KEY empty to run in solo
//  demo mode (data stays in this browser only).
//
//  To share with your crew, create a free Supabase project, run
//  supabase/schema.sql in its SQL editor, then paste the Project URL
//  and the anon / publishable key here (Project Settings → API).
//  The anon key is designed to be public; access is controlled by
//  the row-level security policies in schema.sql.
// ─────────────────────────────────────────────────────────────
export const CONFIG = {
  SUPABASE_URL: 'https://yhgxooskblupvgdwtmwl.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_d53CWKGwlirv9xNRH2JkTg_TORi_XqQ', // publishable key: safe to be public. Never put the secret key here.

  GOAL: 100000, // push-ups per person
  START: '2027-01-01', // official kick-off (reps logged before this still count)
  END: '2027-12-31', // deadline
  MILESTONES: [10000, 50000, 100000], // celebrated for the whole crew when someone crosses one
  CREW_NAME: '100K Club',
};
