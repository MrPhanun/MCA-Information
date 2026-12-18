-- Department is one of a fixed list (or empty): ASSY, MC, PP, QC, PC, Sale, PE, TD, GA, IT.
-- Keep this list the same as DEPARTMENTS in backend/server.js.
-- Database: MCAInfoDB. Safe to run again.
--   sqlcmd -S IT06-PC -E -C -d MCAInfoDB -i backend\db\004_tbUser_Department.sql

IF OBJECT_ID('dbo.CK_tbUser_Department', 'C') IS NULL
  ALTER TABLE dbo.tbUser ADD CONSTRAINT CK_tbUser_Department
    CHECK (Department IN (N'ASSY', N'MC', N'PP', N'QC', N'PC', N'Sale', N'PE', N'TD', N'GA', N'IT'));
GO
