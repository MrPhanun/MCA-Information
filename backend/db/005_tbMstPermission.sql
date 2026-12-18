-- Permissions: for each user and each function (screen), may they Add / Edit / Delete?
-- Functions: inventory, user, permission (keep in step with FUNCTIONS in backend/permissions.js).
-- Users with Role = 'Admin' can always do everything and need no rows here.
-- A user with no row for a function can only view it.
-- Database: MCAInfoDB. Safe to run again.
--   sqlcmd -S IT06-PC -E -C -d MCAInfoDB -i backend\db\005_tbMstPermission.sql

IF OBJECT_ID('dbo.tbMstPermission', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbMstPermission (
    UserId      nvarchar(32) NOT NULL
                CONSTRAINT FK_tbMstPermission_tbUser REFERENCES dbo.tbUser (UserId)
                ON UPDATE CASCADE ON DELETE CASCADE,          -- follows ID changes; removed with the user
    FunctionKey varchar(30)  NOT NULL,                        -- inventory, user, permission
    CanAdd      bit          NOT NULL CONSTRAINT DF_tbMstPermission_CanAdd DEFAULT 0,
    CanEdit     bit          NOT NULL CONSTRAINT DF_tbMstPermission_CanEdit DEFAULT 0,
    CanDelete   bit          NOT NULL CONSTRAINT DF_tbMstPermission_CanDelete DEFAULT 0,
    UpdateBy    nvarchar(60) NULL,
    UpdateDate  datetime     NULL CONSTRAINT DF_tbMstPermission_UpdateDate DEFAULT GETDATE(),
    CONSTRAINT PK_tbMstPermission PRIMARY KEY (UserId, FunctionKey),
    CONSTRAINT CK_tbMstPermission_FunctionKey CHECK (FunctionKey IN ('inventory', 'user', 'permission'))
  );
END
GO
