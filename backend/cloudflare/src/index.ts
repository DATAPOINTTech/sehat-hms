interface Env {
  DB: D1Database;
  APP_ENV?: string;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: corsHeaders });
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';

  if (path === '/api/health' && request.method === 'GET') {
    try {
      await env.DB.prepare('SELECT 1').first();
      return json({
        status: 'healthy',
        database: 'Cloudflare D1 Connected',
        storage: 'R2 not configured',
        is_r2_configured: false,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('D1 health check failed', error);
      return json({ error: 'Database is not available' }, 503);
    }
  }

  if (path === '/api/doctors' && request.method === 'GET') {
    const result = await env.DB.prepare(`
      SELECT d.*,
        (SELECT COUNT(*) FROM doctor_queue q WHERE q.doctor_id = d.id AND q.status = 'Waiting') AS waiting_count,
        (SELECT token_number FROM doctor_queue q WHERE q.doctor_id = d.id AND q.status = 'Called' LIMIT 1) AS current_called_token,
        (SELECT token_number FROM doctor_queue q WHERE q.doctor_id = d.id AND q.status = 'In Consultation' LIMIT 1) AS current_in_consultation_token
      FROM doctors d
      ORDER BY d.id ASC
    `).all();
    return json({ success: true, doctors: result.results });
  }

  if (path === '/api/panels' && request.method === 'GET') {
    const result = await env.DB.prepare(
      'SELECT * FROM panels WHERE is_active = 1 ORDER BY name ASC',
    ).all();
    return json({ success: true, panels: result.results });
  }

  if (path === '/api/patients' && request.method === 'GET') {
    const search = (url.searchParams.get('q') ?? '').trim();
    const patientType = (url.searchParams.get('type') ?? '').trim();
    const category = (url.searchParams.get('category') ?? '').trim();
    const conditions: string[] = [];
    const values: string[] = [];

    if (search) {
      const term = `%${search}%`;
      conditions.push(`(
        p.mr_no LIKE ? OR p.ipd_no LIKE ? OR p.name LIKE ? OR p.surname LIKE ?
        OR p.guardian_name LIKE ? OR p.phone LIKE ? OR p.cnic LIKE ?
      )`);
      values.push(term, term, term, term, term, term, term);
    }
    if (patientType && patientType !== 'All') {
      conditions.push('p.patient_type = ?');
      values.push(patientType);
    }
    if (category && category !== 'All') {
      conditions.push('p.category = ?');
      values.push(category);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const statement = env.DB.prepare(`
      SELECT p.*, d.name AS consultant_name, r.room_number AS active_room_no,
        a.id AS active_admission_id,
        COALESCE(NULLIF(p.temp_consultant_name, ''), d.name, '') AS display_consultant,
        COALESCE(NULLIF(r.room_number, ''), p.current_room_no, '') AS display_room
      FROM patients p
      LEFT JOIN doctors d ON p.consultant_id = d.id
      LEFT JOIN admissions a ON a.patient_id = p.id AND a.status = 'Active'
      LEFT JOIN rooms r ON a.room_id = r.id
      ${where}
      ORDER BY p.id DESC LIMIT 100
    `);
    const result = await statement.bind(...values).all();
    return json({ success: true, patients: result.results });
  }

  if (path === '/' || !path.startsWith('/api/')) {
    return json({
      status: 'online',
      service: 'Sehat HMS REST API (Cloudflare Workers + D1)',
      time: new Date().toISOString(),
    });
  }

  return json({ error: `Endpoint '${path}' is not migrated to the Cloudflare API yet` }, 501);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error('Request failed', error);
      return json({ error: 'The request could not be completed' }, 500);
    }
  },
};
