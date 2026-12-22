CREATE TABLE foods (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    brand TEXT,
    portion_name TEXT,
    portion_mg INTEGER,
    nutrients TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE recipes (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    servings INTEGER NOT NULL DEFAULT 1,
    yield_mg INTEGER,
    ingredients TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE favourites (
    id TEXT PRIMARY KEY NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE diary (
    id TEXT PRIMARY KEY NOT NULL,
    date TEXT NOT NULL,
    meal TEXT NOT NULL,
    food_ref TEXT NOT NULL,
    name TEXT NOT NULL,
    amount_mg INTEGER NOT NULL,
    nutrients TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE water (
    id TEXT PRIMARY KEY NOT NULL,
    date TEXT NOT NULL,
    ml INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE measurements (
    id TEXT PRIMARY KEY NOT NULL,
    date TEXT NOT NULL,
    time TEXT,
    weight_g INTEGER,
    body_fat_permille INTEGER,
    muscle_g INTEGER,
    waist_mm INTEGER,
    hip_mm INTEGER,
    chest_mm INTEGER,
    arm_mm INTEGER,
    thigh_mm INTEGER,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE activity_days (
    id TEXT PRIMARY KEY NOT NULL,
    date TEXT NOT NULL,
    source TEXT NOT NULL,
    steps INTEGER,
    active_kcal INTEGER,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE workouts (
    id TEXT PRIMARY KEY NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT,
    minutes INTEGER,
    kind TEXT NOT NULL,
    active_kcal INTEGER,
    source TEXT,
    note TEXT,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE profile (
    id TEXT PRIMARY KEY NOT NULL,
    sex TEXT,
    birth_date TEXT,
    height_mm INTEGER,
    activity_factor_percent INTEGER,
    adjust_kcal INTEGER,
    protein_g INTEGER,
    carbs_g INTEGER,
    fat_g INTEGER,
    water_ml INTEGER,
    steps INTEGER,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_diary_date ON diary (date);
CREATE INDEX idx_water_date ON water (date);
CREATE INDEX idx_measurements_date ON measurements (date);
CREATE INDEX idx_activity_days_date ON activity_days (date);
CREATE INDEX idx_workouts_date ON workouts (date);
