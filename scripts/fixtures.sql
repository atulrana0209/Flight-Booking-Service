-- Only loaded by the disposable benchmark project, after the two demo flights.
SET SESSION cte_max_recursion_depth=12001;
CREATE TEMPORARY TABLE numbers AS
WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<12000)
SELECT n FROM seq;
INSERT INTO Flights (flightNumber, airplaneId, departureAirportId, arrivalAirportId,
 departureTime, arrivalTime, price, totalSeats, seatCapacity, createdAt, updatedAt)
SELECT CONCAT('FB', n), airplaneId, ELT(1+MOD(n,6),'DEL','BOM','BLR','DEL','BLR','BOM'),
 ELT(1+MOD(n,6),'BOM','DEL','DEL','BLR','BOM','BLR'),
 UTC_DATE()+INTERVAL (24+FLOOR(n/3)) HOUR, UTC_DATE()+INTERVAL (26+FLOOR(n/3)) HOUR,
 1800+MOD(n*137,9000), 150,150,NOW(),NOW()
FROM numbers CROSS JOIN (SELECT airplaneId FROM Flights WHERE id=1) a WHERE n<=6000 ORDER BY n;
INSERT INTO Users (name,email,password,createdAt,updatedAt)
SELECT 'Synthetic', CONCAT('history',n,'@example.invalid'), 'disabled',NOW(),NOW()
FROM numbers WHERE n<=100;
INSERT INTO Bookings (pnr,flightId,userId,status,noOfSeats,totalCost,createdAt,updatedAt)
SELECT CONCAT('L',LPAD(n,11,'0')), f.id, IF(n<=1000,2,3+MOD(n,99)),
 IF(MOD(n,2)=1,'CANCELLED','EXPIRED'), 1, f.price, NOW()-INTERVAL n MINUTE,NOW()
FROM numbers JOIN Flights f ON f.id=3+MOD(n,6000);
INSERT INTO OutboxEvents (id,bookingId,type,payload,availableAt,publishedAt,createdAt,updatedAt)
SELECT UUID(),id,CONCAT('booking.',LOWER(status)),JSON_OBJECT(),createdAt,updatedAt,createdAt,updatedAt FROM Bookings;
INSERT INTO Payments (reference,bookingId,amountMinor,currency,status,refundReference,createdAt,updatedAt)
SELECT UUID(),id,totalCost*100,'INR','REFUNDED',UUID(),createdAt,updatedAt FROM Bookings WHERE status='CANCELLED';
UPDATE Bookings SET paymentRequired=1;
ANALYZE TABLE Flights, Bookings, OutboxEvents, Payments;
