-- Simplify RBAC to three roles: SUPER_ADMIN, STAFF_SCANNER, CUSTOMER.
--
-- Roles are rows in the "roles" table (not a PostgreSQL enum), so this migration is a data migration:
--   1. every user holding ADMIN becomes SUPER_ADMIN (and loses their individual permission grants,
--      which the Super Admin does not need);
--   2. every user holding STAFF_CLERK becomes STAFF_SCANNER, and the STAFF_SCANNER role inherits the
--      clerk's default permissions (box office sales, booking view, booking cancel);
--   3. the ADMIN and STAFF_CLERK roles are removed.
-- Fresh databases have no such rows yet (roles are created by the seed), so every statement is a no-op there.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur."roleId" WHERE r.code = 'ADMIN')
     AND NOT EXISTS (SELECT 1 FROM roles WHERE code = 'SUPER_ADMIN') THEN
    RAISE EXCEPTION 'Cannot migrate ADMIN users: SUPER_ADMIN role is missing. Run the seed first.';
  END IF;
  IF EXISTS (
       SELECT 1 FROM roles r WHERE r.code = 'STAFF_CLERK'
       AND (EXISTS (SELECT 1 FROM user_roles ur WHERE ur."roleId" = r.id) OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp."roleId" = r.id)))
     AND NOT EXISTS (SELECT 1 FROM roles WHERE code = 'STAFF_SCANNER') THEN
    RAISE EXCEPTION 'Cannot migrate STAFF_CLERK users: STAFF_SCANNER role is missing. Run the seed first.';
  END IF;
END $$;

-- 1. ADMIN -> SUPER_ADMIN
INSERT INTO user_roles ("userId", "roleId", "assignedAt")
SELECT ur."userId", sa.id, CURRENT_TIMESTAMP
FROM user_roles ur
JOIN roles adm ON adm.id = ur."roleId" AND adm.code = 'ADMIN'
JOIN roles sa ON sa.code = 'SUPER_ADMIN'
ON CONFLICT ("userId", "roleId") DO NOTHING;

DELETE FROM user_permissions
WHERE "userId" IN (
  SELECT ur."userId" FROM user_roles ur JOIN roles r ON r.id = ur."roleId" WHERE r.code = 'ADMIN'
);

-- 2. STAFF_CLERK -> STAFF_SCANNER
INSERT INTO user_roles ("userId", "roleId", "assignedAt")
SELECT ur."userId", sc.id, CURRENT_TIMESTAMP
FROM user_roles ur
JOIN roles clerk ON clerk.id = ur."roleId" AND clerk.code = 'STAFF_CLERK'
JOIN roles sc ON sc.code = 'STAFF_SCANNER'
ON CONFLICT ("userId", "roleId") DO NOTHING;

INSERT INTO role_permissions ("roleId", "permissionId")
SELECT sc.id, rp."permissionId"
FROM roles clerk
JOIN role_permissions rp ON rp."roleId" = clerk.id
JOIN roles sc ON sc.code = 'STAFF_SCANNER'
WHERE clerk.code = 'STAFF_CLERK'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- 3. Remove the obsolete roles (their user_roles / role_permissions rows are removed explicitly first)
DELETE FROM user_roles WHERE "roleId" IN (SELECT id FROM roles WHERE code IN ('ADMIN', 'STAFF_CLERK'));
DELETE FROM role_permissions WHERE "roleId" IN (SELECT id FROM roles WHERE code IN ('ADMIN', 'STAFF_CLERK'));
DELETE FROM roles WHERE code IN ('ADMIN', 'STAFF_CLERK');
