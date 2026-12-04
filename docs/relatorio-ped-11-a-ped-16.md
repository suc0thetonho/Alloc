# Relatorio de entrega — PED-11 a PED-16

## Entregas implementadas

- `PED-11`: criacao publica de solicitacoes com protocolo, validacao de
  maquina, periodo, quantidade, telefone e e-mail opcional; listagem e detalhe
  protegidos para administradores.
- `PED-12`: aprovacao e recusa protegidas; aprovacao cria uma alocacao e
  atualiza a solicitacao na mesma transacao; recusa nao reserva estoque.
- `PED-13`: rate limit persistente por IP no endpoint publico, CORS explicito em
  producao, segredo JWT obrigatorio, limite de periodo, validacao de entrada e
  locks de solicitacao/maquina para concorrencia.
- `PED-14`: Dockerfile e compose de homologacao local com PostgreSQL,
  healthcheck do banco e migrations versionadas.
- `PED-15`: testes automatizados de pedidos, concorrencia, autorizacao,
  estoque insuficiente e respostas de erro.
- `PED-16`: contrato de API, variaveis de ambiente, migrations, build,
  homologacao e smoke test documentados.

## Verificacao local

Executado na branch desta entrega:

```text
npm run build  -> sucesso
npm test       -> 33 testes passando
docker build --target test --file backend/Dockerfile . -> sucesso
docker compose --env-file backend/.env.staging -f docker-compose.staging.yml up --build -d -> sucesso
```

O ambiente externo de homologacao nao foi publicado nesta entrega porque o
repositorio nao define provedor cloud nem credenciais de banco. O pacote
reprodutivel esta em `docker-compose.staging.yml`; a publicacao final requer
apenas configurar esses valores no provedor escolhido.
