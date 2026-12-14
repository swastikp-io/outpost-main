-- Phase 1 baseline migration: enable core PostgreSQL extensions required by Outpost.
-- Domain tables and Row Level Security policies are added in subsequent phases.

create extension if not exists pgcrypto with schema extensions;

