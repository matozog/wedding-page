-- =============================================================================
-- New page section: attendance confirmation ("Potwierdzenie obecności").
-- Separate migration - a new enum value cannot be used in the transaction
-- that adds it (the section, table and functions follow in the next files).
-- =============================================================================
alter type public.event_section add value 'attendance' before 'location';
