-- Representative query shapes. Use only inside the benchmark project.
EXPLAIN ANALYZE SELECT f.*,a.modelNumber,d.name,r.name,c.name,b.name FROM Flights f
 JOIN Airplanes a ON a.id=f.airplaneId
 JOIN Airports d ON d.code=f.departureAirportId JOIN Cities c ON c.id=d.cityId
 JOIN Airports r ON r.code=f.arrivalAirportId JOIN Cities b ON b.id=r.cityId
 WHERE f.departureAirportId='DEL' AND f.arrivalAirportId='BOM'
 ORDER BY f.price, f.id LIMIT 10;
EXPLAIN ANALYZE SELECT COUNT(*) FROM Flights WHERE departureAirportId='DEL' AND arrivalAirportId='BOM';
EXPLAIN ANALYZE SELECT b.*,f.flightNumber,u.name,p.status FROM Bookings b
 LEFT JOIN Flights f ON b.flightId=f.id LEFT JOIN Users u ON u.id=b.userId
 LEFT JOIN Payments p ON p.bookingId=b.id
 WHERE b.userId=2 ORDER BY b.createdAt DESC,b.id DESC LIMIT 10;
EXPLAIN ANALYZE SELECT id FROM Bookings WHERE status='PENDING' AND expiresAt<=NOW()
 ORDER BY expiresAt,id LIMIT 100;
EXPLAIN ANALYZE SELECT * FROM OutboxEvents WHERE publishedAt IS NULL AND availableAt<=NOW()
 ORDER BY availableAt,createdAt LIMIT 25;
