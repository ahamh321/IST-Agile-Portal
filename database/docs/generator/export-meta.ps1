param([string] $Out)
Add-Type -AssemblyName System.Data
$c = New-Object System.Data.SqlClient.SqlConnection "Server=.\SQLEXPRESS;Database=ISTAgilePortal;Integrated Security=True;TrustServerCertificate=True"
$c.Open()
function Q($sql) { $cmd = $c.CreateCommand(); $cmd.CommandText = $sql; $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader()); ,$t }
function Rows($t) { $list = @(); foreach ($r in $t.Rows) { $o = [ordered]@{}; foreach ($col in $t.Columns) { $v = $r[$col]; if ($v -is [DBNull]) { $v = $null }; $o[$col.ColumnName] = $v }; $list += [pscustomobject]$o }; ,$list }
$meta = [ordered]@{
  columns = Rows (Q @"
SELECT t.name AS tableName, c.column_id AS ord, c.name AS col, ty.name AS type, c.max_length AS maxLength, c.precision, c.scale, c.is_nullable AS nullable, c.is_identity AS isIdentity,
  dc.definition AS defaultValue,
  CASE WHEN EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id) THEN 1 ELSE 0 END AS isPk
FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id
LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
ORDER BY t.name, c.column_id
"@)
  foreignKeys = Rows (Q @"
SELECT fk.name, tp.name AS childTable, cp.name AS childColumn, tr.name AS parentTable, cr.name AS parentColumn, fk.delete_referential_action_desc AS onDelete, c.is_nullable AS nullable
FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
JOIN sys.tables tp ON tp.object_id = fkc.parent_object_id JOIN sys.columns cp ON cp.object_id = fkc.parent_object_id AND cp.column_id = fkc.parent_column_id
JOIN sys.tables tr ON tr.object_id = fkc.referenced_object_id JOIN sys.columns cr ON cr.object_id = fkc.referenced_object_id AND cr.column_id = fkc.referenced_column_id
JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
ORDER BY tp.name, cp.name
"@)
  checks = Rows (Q "SELECT t.name AS tableName, cc.name, cc.definition FROM sys.check_constraints cc JOIN sys.tables t ON t.object_id = cc.parent_object_id ORDER BY t.name, cc.name")
  indexes = Rows (Q @"
SELECT t.name AS tableName, i.name, i.is_unique AS isUnique, i.is_primary_key AS isPk, i.is_unique_constraint AS isUniqueConstraint, i.filter_definition AS filter,
  STUFF((SELECT ', ' + c.name FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0 ORDER BY ic.key_ordinal FOR XML PATH('')), 1, 2, '') AS cols
FROM sys.indexes i JOIN sys.tables t ON t.object_id = i.object_id WHERE i.type > 0 ORDER BY t.name, i.name
"@)
  rolePermissions = Rows (Q "SELECT rp.RoleCode, rp.PermissionCode, p.GroupKey, p.SortOrder FROM RolePermissions rp JOIN Permissions p ON p.Code = rp.PermissionCode")
  permissions = Rows (Q "SELECT Code, GroupKey, SortOrder FROM Permissions ORDER BY SortOrder")
  version = (Q "SELECT @@VERSION AS v").Rows[0].v
}
$c.Dispose()
$meta | ConvertTo-Json -Depth 5 | Out-File -Encoding utf8 $Out
