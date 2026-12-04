-- Correção de segurança (dez/2026)
-- A policy abaixo permitia que qualquer pessoa com a chave anon (pública, no
-- frontend) lesse TODAS as denúncias de todas as empresas.
-- O backend usa service_role e não depende dela.
DROP POLICY IF EXISTS "complaints_public_status" ON complaints;
