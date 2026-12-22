UPDATE measurements SET deleted = 1 WHERE weight_g IS NULL AND body_fat_permille IS NULL;

ALTER TABLE measurements DROP COLUMN muscle_g;
ALTER TABLE measurements DROP COLUMN waist_mm;
ALTER TABLE measurements DROP COLUMN hip_mm;
ALTER TABLE measurements DROP COLUMN chest_mm;
ALTER TABLE measurements DROP COLUMN arm_mm;
ALTER TABLE measurements DROP COLUMN thigh_mm;
