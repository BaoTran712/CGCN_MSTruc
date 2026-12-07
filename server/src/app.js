import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './utils/config.js';
import { projectRoot } from './config/env.js';
import { requireAuth } from './middlewares/authMiddleware.js';
import { requireFileAccess } from './middlewares/fileAccess.js';
import { createRateLimiter } from './middlewares/rateLimiter.js';
import apiRoutes from './routes/api.js';
import { configureProxy } from './utils/proxy.js';

export function createApp() {
  const app=express();
  app.disable('x-powered-by');
  configureProxy(app);
  app.use(cors({
    credentials: true,
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (!config.allowedOrigins.length) return callback(null, config.nodeEnv !== 'production');
      return callback(null, config.allowedOrigins.includes(origin));
    },
  }));
  app.use((req,res,next)=>{
    req.requestId = String(req.headers['x-request-id'] || randomUUID());
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('X-Content-Type-Options','nosniff');
    const local = ['localhost','127.0.0.1','[::1]'].includes(req.hostname);
    res.setHeader('Referrer-Policy',local?'no-referrer-when-downgrade':'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin-allow-popups');
    res.setHeader('X-Frame-Options','SAMEORIGIN');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://accounts.google.com; frame-src 'self' https://accounts.google.com; img-src 'self' data: blob: https://*.googleusercontent.com; style-src 'self' 'unsafe-inline' https://accounts.google.com; connect-src 'self' https://accounts.google.com; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
    );
    if (!local && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(express.json({limit:'2mb'}));
  app.use(express.urlencoded({extended:false,limit:'1mb'}));
  const apiRateLimiter = createRateLimiter({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    max: Number(process.env.RATE_LIMIT_MAX || 300),
  });
  app.use('/api', apiRateLimiter, apiRoutes);
  app.use('/api',(_req,res)=>res.status(404).json({success:false,message:'Không tìm thấy API.'}));
  app.use('/uploads',requireAuth,requireFileAccess,express.static(config.uploadDir,{dotfiles:'deny',fallthrough:false}));
  const dist=path.join(projectRoot,'dist');
  if(config.nodeEnv==='production'){
    if(!fs.existsSync(path.join(dist,'index.html')))throw new Error('Chưa build frontend. Chạy npm run build trước npm start.');
    app.use(express.static(dist,{index:false}));
    app.get('*',(_req,res)=>res.sendFile(path.join(dist,'index.html')));
  }else app.get('/',(_req,res)=>res.json({name:'CTUMP DocuGov Backend Service',status:'Running'}));
  app.use((error,_req,res,_next)=>{
    console.error('[API]',error.code||'',error.message);
    if(res.headersSent)return;
    const status=error.code==='LIMIT_FILE_SIZE'?413:error.code?.startsWith('LIMIT_')?400:
      ['ECONNREFUSED','ETIMEDOUT','PROTOCOL_CONNECTION_LOST','ECONNRESET','SCHEMA_NOT_READY'].includes(error.code)?503:Number(error.status || error.statusCode)||500;
    const msg =
      error.code === 'LIMIT_FILE_SIZE'
        ? 'Tổng dung lượng tệp gửi lên vượt quá giới hạn tối đa 1 GB.'
        : status === 503
        ? 'Cơ sở dữ liệu chưa sẵn sàng. Thao tác chưa được lưu.'
        : config.nodeEnv === 'production' && status === 500
        ? 'Không thể xử lý yêu cầu. Vui lòng thử lại hoặc liên hệ quản trị viên.'
        : error.message;
    res.status(status).json({success:false,message:msg});
  });
  return app;
}
