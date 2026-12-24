/**
 * The Nitro endpoint's view of the owner-only invite administration core. The code lives with
 * the Supabase Edge Function that serves hosted sites; the `.server` name keeps it out of the
 * browser bundle.
 */
export * from '../../../../supabase/functions/_shared/invite-admin.js';
