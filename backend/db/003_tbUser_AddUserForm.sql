-- User page "Add user" form: only ID, Name, Department, Role (User / Admin) and Status.
-- New users are added without a password (they cannot log in until one is set), so PasswordHash may be empty.
-- Database: MCAInfoDB. Safe to run again.
--   sqlcmd -S IT06-PC -E -C -d MCAInfoDB -i backend\db\003_tbUser_AddUserForm.sql

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.tbUser') AND name = 'PasswordHash' AND is_nullable = 0)
  ALTER TABLE dbo.tbUser ALTER COLUMN PasswordHash varchar(200) NULL;
GO

IF OBJECT_ID('dbo.CK_tbUser_Role', 'C') IS NULL
  ALTER TABLE dbo.tbUser ADD CONSTRAINT CK_tbUser_Role CHECK (Role IN (N'User', N'Admin'));
IF OBJECT_ID('dbo.CK_tbUser_Status', 'C') IS NULL
  ALTER TABLE dbo.tbUser ADD CONSTRAINT CK_tbUser_Status CHECK (Status IN (N'Active', N'Inactive'));
GO
