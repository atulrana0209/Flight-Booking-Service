const { MAX_HOLD_MINUTES } = require('./config/server-config');
const { BOOKING_STATUS } = require('./utils/common/enums');

const paths = {};
const string = { type: 'string' };
const integer = { type: 'integer', minimum: 1 };
const date = { type: 'string', format: 'date-time' };
const query = (name, schema = string) => ({ name, in: 'query', schema });
const pages = [query('page', integer), query('limit', { ...integer, maximum: 100 })];

function route(method, path, summary, { admin, auth, fields, required, params = [] } = {}) {
    const url = path.startsWith('/health') ? path : '/api/v1' + path;
    const parameters = [...params];
    if (path.includes('{id}')) parameters.push({ name: 'id', in: 'path', required: true, schema: integer });
    const code = method === 'post' && !path.includes('{id}') && !path.endsWith('signin') &&
        !path.endsWith('sweep-expired') && !path.endsWith('webhook') ? 201 : 200;
    paths[url] ||= {};
    paths[url][method] = {
        summary: admin ? summary + ' (admin)' : summary,
        security: admin || auth ? [{ bearer: [] }] : [],
        parameters,
        requestBody: fields && { required: true, content: { 'application/json': {
            schema: { type: 'object', properties: fields, required: required || Object.keys(fields) }
        } } },
        responses: {
            [code]: { description: 'Success' },
            default: { description: 'Invalid input, authorization failure, conflict, rate limit or service error' }
        }
    };
}

for (const path of ['/health', '/health/live', '/health/ready', '/info']) route('get', path, 'Service status');
const credentials = { email: { ...string, format: 'email' }, password: { ...string, format: 'password' } };
route('post', '/auth/signup', 'Register customer (password 8 characters minimum, 72 bytes maximum)', {
    fields: { name: string, ...credentials, role: { ...string, enum: ['customer'] } }, required: ['name', 'email', 'password']
});
route('post', '/auth/signin', 'Sign in', { fields: credentials });
route('get', '/auth/me', 'Current account', { auth: true });
route('post', '/cities', 'Create city', { admin: true, fields: { name: string } });
for (const resource of ['airplanes', 'airports']) {
    route('get', '/' + resource, 'List ' + resource);
    route('get', '/' + resource + '/{id}', 'Fetch ' + resource.slice(0, -1));
    route('delete', '/' + resource + '/{id}', 'Delete ' + resource.slice(0, -1), { admin: true });
}
route('post', '/airplanes', 'Add aircraft', { admin: true, fields: { modelNumber: string, capacity: integer } });
route('post', '/airports', 'Add airport', { admin: true, fields: {
    name: string, code: string, address: string, cityId: integer
}, required: ['name', 'code', 'cityId'] });
route('get', '/flights', 'Search flights', { params: [...pages, query('trips', { ...string, example: 'DEL-BOM' }),
    query('price', { ...string, example: '100-8000' }), query('tripDate', { ...string, format: 'date' }),
    query('travellers', integer), query('sort', { ...string, example: 'price_ASC,departureTime_DESC' })] });
route('get', '/flights/{id}', 'Flight details');
const flight = { flightNumber: string, airplaneId: integer, departureAirportId: string, arrivalAirportId: string,
    departureTime: date, arrivalTime: date, price: integer, totalSeats: integer };
route('post', '/flights', 'Schedule flight', { admin: true, fields: { ...flight, boardingGate: string }, required: Object.keys(flight) });
route('patch', '/flights/{id}/seats', 'Adjust availability', { admin: true,
    fields: { seats: integer, dec: { type: 'boolean', default: true } }, required: ['seats'] });
route('get', '/bookings', 'List own bookings or all for admins', { auth: true, params: [
    ...pages, query('userId', integer), query('status', { ...string, enum: Object.values(BOOKING_STATUS) })] });
route('post', '/bookings', 'Create booking or hold', { auth: true,
    params: [{ name: 'Idempotency-Key', in: 'header', schema: { ...string, maxLength: 255 } }],
    fields: { flightId: integer, noOfSeats: integer,
        passengers: { type: 'array', description: 'One name per seat. Required outside legacy mode.',
            items: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', maxLength: 80 } } } }, paymentRequired: { type: 'boolean', description: 'Only legacy mode allows opting out' }, status: { ...string, enum: ['CONFIRMED', 'PENDING'] },
        holdDurationMinutes: { ...integer, maximum: MAX_HOLD_MINUTES } }, required: ['flightId'] });
route('get', '/bookings/pnr/{pnr}', 'Find booking by PNR (owner or admin)', { auth: true,
    params: [{ name: 'pnr', in: 'path', required: true, schema: string }] });
route('get', '/bookings/{id}/ticket', 'Download confirmed ticket (owner or admin)', { auth: true });
paths['/api/v1/bookings/{id}/ticket'].get.responses[200].content = {
    'application/pdf': { schema: { type: 'string', format: 'binary' } }
};
route('get', '/bookings/{id}', 'Booking details (owner or admin)', { auth: true });
route('post', '/bookings/sweep-expired', 'Release one batch of due holds', { admin: true });
for (const action of ['confirm', 'cancel']) route('post', '/bookings/{id}/' + action, action + ' booking (owner or admin)', { auth: true });

route('post', '/bookings/{id}/payment', 'Create or resume mock payment (owner, no body)', { auth: true });
route('get', '/bookings/{id}/payment', 'Read mock payment (owner)', { auth: true });
route('post', '/bookings/{id}/refund', 'Cancel and refund full payment (owner)', { auth: true });
route('post', '/payments/webhook', 'Local provider only. HMAC-SHA256 hex over exact JSON bytes', {
    params: [{ name: 'X-Mock-Signature', in: 'header', required: true, schema: string }],
    fields: { reference: { ...string, format: 'uuid' }, amountMinor: integer,
        currency: { ...string, enum: ['INR'] }, outcome: { ...string, enum: ['SUCCESS', 'FAILURE'] } }
});

module.exports = {
    openapi: '3.0.3', info: { title: 'Flight Booking Service', version: '1.0.0' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    paths
};
