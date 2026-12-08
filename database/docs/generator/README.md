# Design document generator

Rebuilds `../IST-Agile-Portal-Database-Design.docx` from the installed database, so the
diagrams and data dictionary always match the schema. Needs Node, Google Chrome and a database
created with `../../deploy.ps1`.

```powershell
npm install                                  # once, in this folder
.\export-meta.ps1 -Out .\meta.json           # read the structure from .\SQLEXPRESS
node diagrams.mjs $PWD                       # render the diagrams to img\ (headless Chrome needs the full path)
node build-doc.mjs $PWD ..\IST-Agile-Portal-Database-Design.docx
```

`areas.json` says which tables each area diagram shows. Open the result in Word and update the
table of contents (right-click it, Update Field) to fill in the page numbers.
