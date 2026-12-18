-- Inventory count: one row per asset that has been counted (scan the label, press Count).
-- An asset with no row here is "not counted yet".
-- Database: AccountingDB (same as tbMstAsset). Safe to run again: it only creates what is missing.
--   sqlcmd -S IT06-PC -E -C -d AccountingDB -i backend\db\006_tbInventoryAsset.sql

IF OBJECT_ID('dbo.tbInventoryAsset', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.tbInventoryAsset (
    Id          bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_tbInventoryAsset PRIMARY KEY,
    AssetCode   nvarchar(30)  NOT NULL CONSTRAINT UQ_tbInventoryAsset_AssetCode UNIQUE
                              CONSTRAINT FK_tbInventoryAsset_tbMstAsset
                              REFERENCES dbo.tbMstAsset (AssetCode) ON UPDATE CASCADE ON DELETE CASCADE,
    -- What the asset looked like when it was counted
    ProductName nvarchar(200) NOT NULL,
    Model       nvarchar(100) NOT NULL CONSTRAINT DF_tbInventoryAsset_Model DEFAULT '',
    Location    nvarchar(100) NOT NULL CONSTRAINT DF_tbInventoryAsset_Location DEFAULT '',
    CountBy     nvarchar(60)  NOT NULL,   -- user ID from the login session
    CountDate   datetime      NOT NULL CONSTRAINT DF_tbInventoryAsset_CountDate DEFAULT GETDATE()
  );
END
GO
