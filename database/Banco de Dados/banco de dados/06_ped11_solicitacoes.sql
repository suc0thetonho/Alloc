-- PED-11/PED-12 | Campos de protocolo, contacto e decisao das solicitacoes.
BEGIN;

ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS protocolo VARCHAR(32);
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS email_cliente VARCHAR(255);
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS motivo_recusa VARCHAR(500);
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS observacoes TEXT;

UPDATE solicitacoes
   SET protocolo = CONCAT('LEGACY-', id)
 WHERE protocolo IS NULL;

ALTER TABLE solicitacoes ALTER COLUMN protocolo SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitacoes_protocolo ON solicitacoes(protocolo);
CREATE INDEX IF NOT EXISTS idx_solicitacoes_status_data ON solicitacoes(status, data_inicio, data_fim);

COMMIT;
