-- Run once as the MySQL root user. Change the password here AND in .env.
CREATE DATABASE IF NOT EXISTS taj_hotel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'taj_user'@'localhost' IDENTIFIED BY 'ChangeMe_123!';
CREATE USER IF NOT EXISTS 'taj_user'@'127.0.0.1' IDENTIFIED BY 'ChangeMe_123!';
GRANT ALL PRIVILEGES ON taj_hotel.* TO 'taj_user'@'localhost';
GRANT ALL PRIVILEGES ON taj_hotel.* TO 'taj_user'@'127.0.0.1';
-- Used only by 'python manage.py test'
GRANT ALL PRIVILEGES ON test_taj_hotel.* TO 'taj_user'@'localhost';
GRANT ALL PRIVILEGES ON test_taj_hotel.* TO 'taj_user'@'127.0.0.1';
FLUSH PRIVILEGES;
