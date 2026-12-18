-- Asset master (Asset Control / Inventory): one row per asset.
-- Database: AccountingDB. Run once per server (dev: IT06-PC). Safe to run again: it only creates what is missing.
--   sqlcmd -S IT06-PC -E -C -d AccountingDB -i backend\db\001_tbMstAsset.sql

IF OBJECT_ID('dbo.tbMstAsset', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbMstAsset (
    Id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_tbMstAsset PRIMARY KEY,
    AssetCode   nvarchar(30)  NOT NULL CONSTRAINT UQ_tbMstAsset_AssetCode UNIQUE,   -- e.g. AST-0001
    ProductName nvarchar(200) NOT NULL,
    Category    nvarchar(100) NOT NULL CONSTRAINT DF_tbMstAsset_Category DEFAULT '',
    Location    nvarchar(100) NOT NULL CONSTRAINT DF_tbMstAsset_Location DEFAULT '',
    Quantity    int           NOT NULL CONSTRAINT DF_tbMstAsset_Quantity DEFAULT 1
                              CONSTRAINT CK_tbMstAsset_Quantity CHECK (Quantity >= 0),
    Status      nvarchar(30)  NOT NULL CONSTRAINT DF_tbMstAsset_Status DEFAULT 'In use',
                              -- In use, Maintenance, Calibration due, Spare, Disposed
    RegBy       nvarchar(60)  NULL,
    RegDate     datetime      NULL CONSTRAINT DF_tbMstAsset_RegDate DEFAULT GETDATE(),
    UpdateBy    nvarchar(60)  NULL,
    UpdateDate  datetime      NULL CONSTRAINT DF_tbMstAsset_UpdateDate DEFAULT GETDATE()
  );
END
GO

-- Search on the Inventory page filters by Product Name and Location
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tbMstAsset_ProductName' AND object_id = OBJECT_ID('dbo.tbMstAsset'))
  CREATE INDEX IX_tbMstAsset_ProductName ON dbo.tbMstAsset (ProductName);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tbMstAsset_Location' AND object_id = OBJECT_ID('dbo.tbMstAsset'))
  CREATE INDEX IX_tbMstAsset_Location ON dbo.tbMstAsset (Location);
GO
