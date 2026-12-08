-- Reserved official identity: username RoShop_Official, profile identifier "Official", display name "RoShop".
-- Enforced in the database so no endpoint, bug or future code path can claim, duplicate, rename or remove it.
-- accounts.username is already COLLATE NOCASE UNIQUE, so case variants can never coexist; these triggers add the reservation itself.
-- "Squashed" form = lowercase with "_" and "-" removed, so RoShop_Official / roshop-official / RO_SHOP_OFFICIAL all match.

CREATE TRIGGER accounts_official_insert BEFORE INSERT ON accounts
WHEN (lower(replace(replace(NEW.username,'_',''),'-','')) = 'roshopofficial' OR lower(NEW.uid) = 'official' OR NEW.role = 'platform_owner')
 AND NOT (NEW.role = 'platform_owner' AND NEW.username COLLATE BINARY = 'RoShop_Official' AND NEW.uid COLLATE BINARY = 'Official')
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

CREATE TRIGGER accounts_official_update BEFORE UPDATE OF username, uid, role ON accounts
WHEN (OLD.role = 'platform_owner' AND (NEW.role <> 'platform_owner' OR NEW.username COLLATE BINARY <> OLD.username COLLATE BINARY OR NEW.uid COLLATE BINARY <> OLD.uid COLLATE BINARY))
  OR (OLD.role <> 'platform_owner' AND (NEW.role = 'platform_owner' OR lower(replace(replace(NEW.username,'_',''),'-','')) = 'roshopofficial' OR lower(NEW.uid) = 'official'))
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

CREATE TRIGGER accounts_official_delete BEFORE DELETE ON accounts
WHEN OLD.role = 'platform_owner'
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

-- The profile identifier "Official" may only belong to the Platform Owner account's profile, and keeps the display name "RoShop".
CREATE TRIGGER profiles_official_insert BEFORE INSERT ON profiles
WHEN lower(NEW.uid) = 'official'
 AND NOT (NEW.uid COLLATE BINARY = 'Official' AND NEW.entity_type = 'account' AND NEW.display_name COLLATE BINARY = 'RoShop'
          AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.entity_id AND a.role = 'platform_owner'))
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

CREATE TRIGGER profiles_official_update BEFORE UPDATE OF uid, entity_type, entity_id, display_name ON profiles
WHEN (OLD.uid COLLATE BINARY = 'Official' AND (NEW.uid COLLATE BINARY <> OLD.uid COLLATE BINARY OR NEW.entity_type <> OLD.entity_type OR NEW.entity_id <> OLD.entity_id OR NEW.display_name COLLATE BINARY <> OLD.display_name COLLATE BINARY))
  OR (OLD.uid COLLATE BINARY <> 'Official' AND lower(NEW.uid) = 'official')
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

CREATE TRIGGER profiles_official_delete BEFORE DELETE ON profiles
WHEN OLD.uid COLLATE BINARY = 'Official'
BEGIN SELECT RAISE(ABORT, 'reserved official identity'); END;

-- Shops and shop profiles can never use the platform name.
CREATE TRIGGER shops_reserved_name_insert BEFORE INSERT ON shops
WHEN lower(NEW.name) LIKE '%roshop%'
BEGIN SELECT RAISE(ABORT, 'reserved name'); END;

CREATE TRIGGER shops_reserved_name_update BEFORE UPDATE OF name ON shops
WHEN lower(NEW.name) LIKE '%roshop%'
BEGIN SELECT RAISE(ABORT, 'reserved name'); END;
