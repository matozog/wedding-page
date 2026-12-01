-- =============================================================================
-- New page section: blog ("Blog") - threads, comments and reactions.
-- Separate migration - a new enum value cannot be used in the transaction
-- that adds it (the section, tables and functions follow in the next file).
-- =============================================================================
alter type public.event_section add value 'blog' before 'location';
