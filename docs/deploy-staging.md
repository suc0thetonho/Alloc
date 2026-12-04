# Homologacao local do Alloc

Este procedimento reproduz um ambiente de testes com PostgreSQL e backend sem
depender de CI/CD. Ele e adequado para validar a entrega antes de publicar em
um provedor externo.

## Preparar variaveis

No PowerShell:

```powershell
Copy-Item backend/.env.staging.example backend/.env.staging
```

Preencha `JWT_SECRET` com um valor aleatorio de pelo menos 32 caracteres,
`POSTGRES_PASSWORD` com uma senha forte e `CORS_ORIGIN` com a origem real antes
de compartilhar o ambiente. O arquivo `.env.staging` nao deve ser commitado.

## Subir a homologacao

```powershell
docker compose --env-file backend/.env.staging -f docker-compose.staging.yml up --build -d
```

O backend fica em `http://localhost:3000`. As migrations `01`, `05`, `06` e `07`
sao executadas no start do container e registradas na tabela
`schema_migrations`, portanto reiniciar o backend nao repete migrations.

## Smoke test

```powershell
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:3000/api/v1/machines
```

Para acompanhar logs e encerrar o ambiente:

```powershell
docker compose --env-file backend/.env.staging -f docker-compose.staging.yml logs -f backend
docker compose --env-file backend/.env.staging -f docker-compose.staging.yml down
```

As portas do banco e da API ficam vinculadas ao loopback do host por padrao.
Em um ambiente externo, publique a API por um proxy TLS e mantenha o
PostgreSQL apenas na rede interna.

Para executar os testes dentro do estagio de compilacao:

```powershell
docker build --target test --file backend/Dockerfile .
```

O compose e o Dockerfile deixam o ambiente pronto para um servico de
homologacao, mas a publicacao em cloud ainda exige escolher o provedor, criar
o banco gerenciado e configurar os segredos desse provedor.
