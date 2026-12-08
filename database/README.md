# Database

SQL Server scripts for the IST Agile Portal, and the design document.

| Path | What it is |
| --- | --- |
| `scripts/01-create-database.sql` | Creates the empty `ISTAgilePortal` database. |
| `scripts/02-schema.sql` | Tables, keys, relations, checks and indexes. |
| `scripts/03-reference-data.sql` | Roles, permissions, the starting Roles & permissions matrix, phases, working days. |
| `scripts/04-starting-data.sql` | The published site's starting data: people (password `123456`, changed at the first sign-in), products, main clients, projects, task types, priorities, settings. |
| `deploy.ps1` | Runs the four scripts in order. |
| `docs/IST-Agile-Portal-Database-Design.docx` | Diagrams (ERD, per area, task statuses, sign-in), relationships, data dictionary. |

## Create the database

```powershell
.\deploy.ps1                          # .\SQLEXPRESS on this PC, Windows authentication
.\deploy.ps1 -Server "db01\SQL2022"   # another server
.\deploy.ps1 -Recreate                # drop it and start again (deletes all data)
```

## Changing the schema

`02-schema.sql` is the source of truth; the backend maps to it (`backend/src/IstAgilePortal.Api/Data`) without EF migrations. When you change a table:

1. Change `02-schema.sql` (and the seed scripts if needed).
2. Change the entity in `Data/Entities.cs` and its mapping in `Data/PortalDbContext.cs`.
3. For a database that already has data, write the matching `ALTER` script; `deploy.ps1` only creates new databases.
4. Run the backend tests: they rebuild a test database from these scripts.
5. Rebuild the design document (`docs/generator/README.md`).
