const PDFDocument = require('pdfkit');
const { buffer } = require('node:stream/consumers');
const AppError = require('../utils/errors/app-error');

module.exports = async function ticket(booking) {
    const { pnr, payment, passengers, flightDetail: flight } = booking;
    if (booking.status !== 'CONFIRMED' || (booking.paymentRequired && payment?.status !== 'PAID')) {
        throw new AppError('Ticket requires a confirmed booking', 409);
    }
    const pdf = new PDFDocument({ size: 'A4', margin: 48 });
    pdf.fillColor('#105659').font('Helvetica-Bold').fontSize(14).text('E-TICKET     /     CONFIRMED');
    pdf.moveDown().fontSize(26).text(flight.departureAirportId + '   to   ' + flight.arrivalAirportId);
    pdf.fontSize(16).text('PNR   ' + pnr);
    pdf.moveDown().font('Helvetica').fillColor('#192e40').fontSize(12);
    pdf.text('Flight   ' + flight.flightNumber);
    pdf.text('Departure   ' + flight.departureTime.toISOString());
    pdf.text('Arrival   ' + flight.arrivalTime.toISOString());
    pdf.moveDown().text('Total   INR ' + booking.totalCost + '      Payment   ' + (payment?.status || 'Legacy'));
    pdf.moveDown().font('Helvetica-Bold').text('Passengers   /   ' + booking.noOfSeats);
    pdf.font('Helvetica');
    if (!passengers) pdf.text('Passenger names unavailable on this legacy booking');
    else passengers.forEach(({ name }, i) => pdf.text((i + 1) + '.   ' + name));
    pdf.end();
    return buffer(pdf);
};
