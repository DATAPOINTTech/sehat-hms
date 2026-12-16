-- D1 schema based on backend/init_db.php.
-- Keep schema changes in new numbered migration files; do not edit an applied migration.

CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mr_no TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    gender TEXT NOT NULL DEFAULT '',
    dob TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT,
    address TEXT,
    blood_group TEXT,
    emergency_contact TEXT,
    ipd_no TEXT,
    patient_type TEXT NOT NULL DEFAULT 'OPD',
    prefix TEXT DEFAULT 'Mr.',
    surname TEXT DEFAULT '',
    relation_type TEXT DEFAULT 'S/o',
    guardian_name TEXT DEFAULT '',
    cnic TEXT DEFAULT '',
    category TEXT DEFAULT 'Self-Pay',
    panel_name TEXT DEFAULT '',
    panel_ref_no TEXT DEFAULT '',
    consultant_id INTEGER,
    temp_consultant_name TEXT DEFAULT '',
    current_room_no TEXT DEFAULT '',
    patient_status TEXT DEFAULT 'Registered',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS doctors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    consultation_fee REAL NOT NULL DEFAULT 50.00,
    room_no TEXT,
    status TEXT DEFAULT 'Available'
);

CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    doctor_id INTEGER NOT NULL,
    booking_source TEXT NOT NULL DEFAULT 'Online',
    appointment_date TEXT NOT NULL,
    time_slot TEXT NOT NULL,
    symptoms TEXT,
    status TEXT DEFAULT 'Scheduled',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
    FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS doctor_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_id INTEGER NOT NULL,
    patient_id INTEGER NOT NULL,
    appointment_id INTEGER,
    token_number INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Waiting',
    called_at TEXT,
    started_at TEXT,
    completed_at TEXT,
    source TEXT DEFAULT 'Walk-in',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS consultations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    doctor_id INTEGER NOT NULL,
    queue_token_id INTEGER,
    vitals TEXT,
    chief_complaint TEXT,
    diagnosis TEXT,
    clinical_notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
    FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prescriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    consultation_id INTEGER NOT NULL,
    medicine_name TEXT NOT NULL,
    dosage TEXT NOT NULL,
    frequency TEXT NOT NULL,
    duration TEXT NOT NULL,
    instructions TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (consultation_id) REFERENCES consultations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lab_catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    test_name TEXT NOT NULL,
    category TEXT NOT NULL,
    fee REAL NOT NULL,
    normal_range TEXT,
    unit TEXT
);

CREATE TABLE IF NOT EXISTS lab_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    consultation_id INTEGER,
    patient_id INTEGER NOT NULL,
    doctor_id INTEGER NOT NULL,
    test_catalog_id INTEGER NOT NULL,
    status TEXT DEFAULT 'Pending',
    result_value TEXT,
    remarks TEXT,
    report_file_url TEXT,
    report_file_key TEXT,
    completed_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
    FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
    FOREIGN KEY (test_catalog_id) REFERENCES lab_catalog(id)
);

CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_number TEXT NOT NULL UNIQUE,
    ward_category TEXT NOT NULL,
    daily_rate REAL NOT NULL,
    status TEXT DEFAULT 'Available',
    current_admission_id INTEGER,
    room_rate REAL NOT NULL DEFAULT 0,
    ac_rate REAL NOT NULL DEFAULT 0,
    has_ac INTEGER NOT NULL DEFAULT 0,
    ac_working INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS admissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    doctor_id INTEGER NOT NULL,
    consultation_id INTEGER,
    room_id INTEGER,
    diagnosis TEXT NOT NULL,
    inpatient_prescriptions TEXT,
    admitted_at TEXT DEFAULT CURRENT_TIMESTAMP,
    discharged_at TEXT,
    total_days INTEGER DEFAULT 1,
    status TEXT DEFAULT 'Active',
    notes TEXT,
    temp_consultant_name TEXT DEFAULT '',
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
    FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
    FOREIGN KEY (room_id) REFERENCES rooms(id)
);

CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_no TEXT NOT NULL UNIQUE,
    patient_id INTEGER NOT NULL,
    subtotal REAL NOT NULL DEFAULT 0,
    discount REAL NOT NULL DEFAULT 0,
    tax REAL NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL DEFAULT 0,
    paid_amount REAL NOT NULL DEFAULT 0,
    payment_status TEXT DEFAULT 'Unpaid',
    payment_method TEXT DEFAULT 'Cash',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    shift_session_id INTEGER,
    collected_by INTEGER,
    admission_id INTEGER,
    room_label TEXT DEFAULT '',
    consultant_label TEXT DEFAULT '',
    bill_type TEXT DEFAULT 'Standard',
    advance_deducted REAL DEFAULT 0,
    refund_amount REAL DEFAULT 0,
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    item_description TEXT NOT NULL,
    unit_price REAL NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    total_price REAL NOT NULL,
    reference_id INTEGER,
    sort_order INTEGER DEFAULT 0,
    FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS panels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    code TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    department TEXT,
    email TEXT,
    phone TEXT,
    shift TEXT DEFAULT 'Morning (08:00 AM - 04:00 PM)',
    salary REAL DEFAULT 0,
    status TEXT DEFAULT 'Active',
    permissions TEXT NOT NULL DEFAULT '[]',
    doctor_id INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS shift_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    shift_type TEXT NOT NULL DEFAULT 'Morning',
    is_overtime INTEGER NOT NULL DEFAULT 0,
    overtime_hours REAL NOT NULL DEFAULT 0,
    overtime_reason TEXT DEFAULT '',
    opening_cash REAL NOT NULL DEFAULT 0,
    expected_cash REAL NOT NULL DEFAULT 0,
    actual_cash REAL,
    discrepancy REAL,
    handover_to_name TEXT DEFAULT '',
    closing_notes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Open',
    started_at TEXT DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT,
    audit_action TEXT DEFAULT '',
    audit_notes TEXT DEFAULT '',
    reviewed_by_name TEXT DEFAULT '',
    reviewed_at TEXT,
    previous_shift_id INTEGER,
    previous_closing_cash REAL,
    handover_variance REAL DEFAULT 0,
    handover_status TEXT DEFAULT 'Matched',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cash_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shift_session_id INTEGER,
    user_id INTEGER,
    patient_id INTEGER,
    invoice_id INTEGER,
    entry_type TEXT NOT NULL,
    direction TEXT NOT NULL DEFAULT 'IN',
    amount REAL NOT NULL,
    payment_method TEXT DEFAULT 'Cash',
    reference_no TEXT DEFAULT '',
    description TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    payee_name TEXT DEFAULT '',
    service_category TEXT DEFAULT '',
    comp_crw REAL DEFAULT 0,
    handover_amount REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shift_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shift_name TEXT NOT NULL UNIQUE,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admission_room_stays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admission_id INTEGER NOT NULL,
    room_id INTEGER NOT NULL,
    room_number TEXT NOT NULL,
    ward_category TEXT NOT NULL,
    room_rate REAL NOT NULL,
    ac_rate REAL NOT NULL DEFAULT 0,
    ac_days_override INTEGER,
    ac_adjustment_reason TEXT DEFAULT '',
    started_at TEXT DEFAULT CURRENT_TIMESTAMP,
    ended_at TEXT,
    days_stayed INTEGER DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (admission_id) REFERENCES admissions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_appointments_date_doctor ON appointments(appointment_date, doctor_id);
CREATE INDEX IF NOT EXISTS idx_queue_doctor_status ON doctor_queue(doctor_id, status);
CREATE INDEX IF NOT EXISTS idx_queue_patient ON doctor_queue(patient_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_patient ON lab_orders(patient_id);
CREATE INDEX IF NOT EXISTS idx_admissions_patient_status ON admissions(patient_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_patient ON invoices(patient_id);
CREATE INDEX IF NOT EXISTS idx_cash_ledger_shift ON cash_ledger(shift_session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_room_stays_admission ON admission_room_stays(admission_id, is_active);
