const fs = require('fs');
const path = require('path');
const { createLogger, format, transports } = require('winston');
const DailyRotateFile = require('winston-daily-rotate-file');

const logDir = path.join(__dirname, '..', '..', 'logs', 'rotation');
const isProduction = process.env.NODE_ENV === 'production';
const loggerLevel = String(process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug')).toLowerCase();

if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
}

const jsonFormat = format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    format.splat(),
    format.json(),
);

const consoleFormat = format.combine(
    format.colorize(),
    format.timestamp({ format: 'HH:mm:ss' }),
    format.printf(({ timestamp, level, message, ...meta }) => {
        const metaText = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
        return `${timestamp} ${level}: ${message}${metaText}`;
    }),
);

const loggerTransports = [
    new DailyRotateFile({
        filename: path.join(logDir, 'app-%DATE%.log'),
        datePattern: 'YYYY-MM-DD',
        zippedArchive: false,
        maxSize: '10m',
        maxFiles: '14d',
        level: loggerLevel,
        format: jsonFormat,
    }),
    new DailyRotateFile({
        filename: path.join(logDir, 'error-%DATE%.log'),
        datePattern: 'YYYY-MM-DD',
        zippedArchive: false,
        maxSize: '10m',
        maxFiles: '30d',
        level: 'error',
        format: jsonFormat,
    }),
    new transports.Console({
        level: loggerLevel,
        format: isProduction ? jsonFormat : consoleFormat,
    }),
];

const logger = createLogger({
    level: loggerLevel,
    transports: loggerTransports,
    exitOnError: false,
});

function requestMeta(req) {
    if (!req) {
        return {};
    }

    return {
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
        userId: req.session && req.session.userId ? String(req.session.userId) : null,
        username: req.session && req.session.username ? String(req.session.username) : null,
    };
}

module.exports = {
    logger,
    requestMeta,
};