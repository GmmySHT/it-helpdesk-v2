CREATE TABLE IF NOT EXISTS rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    location VARCHAR(120),
    description TEXT,
    capacity INT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS room_bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT room_bookings_time_check CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_room_bookings_room_time ON room_bookings(room_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_room_bookings_user ON room_bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_room_bookings_status ON room_bookings(status);

INSERT INTO rooms (name, location, description, capacity, is_active)
SELECT v.name, v.location, v.description, v.capacity, TRUE
FROM (VALUES
    ('Ruang Belajar', 'Gedung Utama', 'Ruang untuk belajar dan diskusi', 20),
    ('Ruang PT', 'Gedung Utama', 'Ruang PT', 15),
    ('Ruang Rapat Lt 4', 'Lantai 4', 'Ruang rapat lantai 4', 12),
    ('Ruang Rapat Lt 3', 'Lantai 3', 'Ruang rapat lantai 3', 12)
) AS v(name, location, description, capacity)
WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.name = v.name);
