// Development-only provider. Retry the same command after any lost response.
require('dotenv').config();
if (!['development', 'test'].includes(process.env.NODE_ENV || 'development')) throw new Error('Local simulation only');
const { Payment, sequelize } = require('../src/models');
const { sign } = require('../src/services/mock-provider');

async function simulate() {
    const [, , reference, outcome] = process.argv;
    if (!reference || !['SUCCESS', 'FAILURE'].includes(outcome)) throw new Error('Expected reference and SUCCESS or FAILURE');
    const payment = await Payment.findByPk(reference);
    if (!payment) throw new Error('Unknown payment');
    const body = JSON.stringify({ reference, outcome, currency: payment.currency, amountMinor: Number(payment.amountMinor) });
    const url = `http://127.0.0.1:${process.env.PORT || 3000}/api/v1/payments/webhook`;
    const response = await fetch(url, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', 'X-Mock-Signature': sign(body) }
    });
    if (!response.ok) throw new Error('Provider delivery failed');
    console.log('Mock result accepted');
}

simulate().catch(() => {
    console.error('Check the local provider, reference and outcome. Retry the same signed result if delivery failed.');
    process.exitCode = 1;
}).finally(() => sequelize.close());
