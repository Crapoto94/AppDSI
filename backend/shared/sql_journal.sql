-- Journal ciblé : changements de structure (toute la base), suppressions et vidages
-- des tables de hub_tickets. Rejoué à chaque démarrage (idempotent).
-- Les déclencheurs n'interrompent jamais l'instruction tracée : une erreur du
-- journal ne produit qu'un avertissement.

CREATE SCHEMA IF NOT EXISTS journal;

CREATE TABLE IF NOT EXISTS journal.evenements (
  id          bigserial PRIMARY KEY,
  quand       timestamptz NOT NULL DEFAULT clock_timestamp(),
  type        text NOT NULL,          -- structure | suppression_objet | suppression_lignes | vidage
  commande    text,
  objet       text,
  lignes      integer,
  cles        text,                   -- numéros de tickets (ou id) touchés, 200 au plus
  compte      text DEFAULT session_user,
  programme   text DEFAULT current_setting('application_name', true),
  adresse     inet DEFAULT inet_client_addr(),
  requete     text DEFAULT left(current_query(), 2000)
);
CREATE INDEX IF NOT EXISTS idx_journal_quand ON journal.evenements(quand);

CREATE OR REPLACE FUNCTION journal.tracer_structure() RETURNS event_trigger
LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  -- Les « ADD COLUMN IF NOT EXISTS » du démarrage ne changent rien : non tracés.
  IF current_query() ~* 'ADD COLUMN IF NOT EXISTS' AND current_query() !~* '\mDROP\M' THEN RETURN; END IF;
  INSERT INTO journal.evenements(type, commande, objet)
  SELECT 'structure', c.command_tag, c.object_identity
    FROM pg_event_trigger_ddl_commands() c
   WHERE COALESCE(c.schema_name, '') NOT LIKE 'pg\_%' AND COALESCE(c.schema_name, '') <> 'journal';
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'journal structure : %', SQLERRM;
END $f$;

CREATE OR REPLACE FUNCTION journal.tracer_drop() RETURNS event_trigger
LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO journal.evenements(type, commande, objet)
  SELECT 'suppression_objet', tg_tag, o.object_type || ' ' || o.object_identity
    FROM pg_event_trigger_dropped_objects() o
   WHERE (o.original OR o.object_type IN ('table constraint', 'default value', 'sequence'))
     AND NOT o.is_temporary AND COALESCE(o.schema_name, '') NOT LIKE 'pg\_%';
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'journal suppression : %', SQLERRM;
END $f$;

CREATE OR REPLACE FUNCTION journal.tracer_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $f$
DECLARE n integer; k text;
BEGIN
  SELECT count(*) INTO n FROM anciennes;
  IF n > 0 THEN
    SELECT string_agg(v, ',') INTO k FROM (
      SELECT DISTINCT COALESCE(to_jsonb(a)->>'ticket_id', to_jsonb(a)->>'glpi_id', to_jsonb(a)->>'id') AS v
        FROM anciennes a LIMIT 200) s;
    INSERT INTO journal.evenements(type, commande, objet, lignes, cles)
    VALUES ('suppression_lignes', TG_OP, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, n, k);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'journal lignes : %', SQLERRM; RETURN NULL;
END $f$;

CREATE OR REPLACE FUNCTION journal.tracer_truncate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO journal.evenements(type, commande, objet)
  VALUES ('vidage', TG_OP, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'journal vidage : %', SQLERRM; RETURN NULL;
END $f$;

DO $d$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'journal_structure') THEN
    CREATE EVENT TRIGGER journal_structure ON ddl_command_end EXECUTE FUNCTION journal.tracer_structure();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'journal_drop') THEN
    CREATE EVENT TRIGGER journal_drop ON sql_drop EXECUTE FUNCTION journal.tracer_drop();
  END IF;
  -- Tables des tickets, y compris celles créées depuis le dernier démarrage.
  FOR t IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'hub_tickets'::regnamespace AND c.relkind = 'r'
              AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'journal_delete')
  LOOP
    EXECUTE format('CREATE TRIGGER journal_delete AFTER DELETE ON hub_tickets.%I REFERENCING OLD TABLE AS anciennes FOR EACH STATEMENT EXECUTE FUNCTION journal.tracer_delete()', t);
    EXECUTE format('CREATE TRIGGER journal_truncate AFTER TRUNCATE ON hub_tickets.%I FOR EACH STATEMENT EXECUTE FUNCTION journal.tracer_truncate()', t);
  END LOOP;
END $d$;

-- Conservation : 6 mois.
DELETE FROM journal.evenements WHERE quand < now() - INTERVAL '6 months';
