-- MCA Information database and its user table.
-- Run once per server (dev: IT06-PC). Safe to run again: it only creates what is missing.
--   sqlcmd -S IT06-PC -E -C -i backend\db\002_MCAInfoDB_tbUser.sql

IF DB_ID('MCAInfoDB') IS NULL
  CREATE DATABASE MCAInfoDB;
GO

USE MCAInfoDB;
GO

-- Login users. Passwords are never stored as text: PasswordHash holds a salted scrypt hash
-- made by backend/tools/hash-password.js, in the form  scrypt$<N>$<salt hex>$<hash hex>.
IF OBJECT_ID('dbo.tbUser', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbUser (
    Id           bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_tbUser PRIMARY KEY,
    UserId       nvarchar(32)  NOT NULL CONSTRAINT UQ_tbUser_UserId UNIQUE,   -- what the user types to log in
    Username     nvarchar(80)  NULL,                                           -- display name
    PasswordHash varchar(200)  NOT NULL,
    Email        nvarchar(120) NULL,
    Department   nvarchar(60)  NULL,
    Role         nvarchar(20)  NULL,                                           -- Admin, Staff, Viewer
    Status       nvarchar(10)  NOT NULL CONSTRAINT DF_tbUser_Status DEFAULT 'Active',  -- Active, Inactive
    RegBy        nvarchar(60)  NULL,
    RegDate      datetime      NULL CONSTRAINT DF_tbUser_RegDate DEFAULT GETDATE(),
    UpdateBy     nvarchar(60)  NULL,
    UpdateDate   datetime      NULL CONSTRAINT DF_tbUser_UpdateDate DEFAULT GETDATE()
  );
END
GO
