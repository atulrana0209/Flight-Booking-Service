const router = require('express').Router();
const { authenticate } = require('../../middlewares/auth-middlewares');
const payments = require('../../services/payment-service');
const provider = require('../../services/mock-provider');
const AppError = require('../../utils/errors/app-error');

function handle(operation) {
    return async (req, res, next) => {
        try {
            if (operation === 'initiate') provider.requireProvider();
            if (Object.keys(req.body || {}).length) throw new AppError('No payment details accepted', 400);
            const payment = await payments.ownerOperation(req.params.id, req.user.id, operation);
            res.json({ success: true, data: payment, message: 'Payment status', error: {} });
        } catch (error) { next(error); }
    };
}

router.post('/bookings/:id/payment', authenticate, handle('initiate'));
router.get('/bookings/:id/payment', authenticate, handle('read'));
router.post('/bookings/:id/refund', authenticate, handle('refund'));
router.post('/payments/webhook', async (req, res, next) => {
    try {
        const result = provider.verify(req.body, req.get('X-Mock-Signature'));
        await payments.settle(result);
        res.json({ success: true, data: {}, message: 'Result accepted', error: {} });
    } catch (error) { next(error); }
});

module.exports = router;
