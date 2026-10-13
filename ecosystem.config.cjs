module.exports = {
  apps: [
    {
      name: 'socialsky-backend',
      script: 'dist/server.js',
      instances: process.env.API_INSTANCES || 1,
      exec_mode: process.env.API_EXEC_MODE || 'fork',
      autorestart: true,
      max_memory_restart: process.env.API_MAX_MEMORY_RESTART || '750M',
      env: {
        NODE_ENV: process.env.NODE_ENV || 'production',
        JOB_SYSTEM: 'mongodb',
      },
    },
    {
      name: 'socialsky-worker',
      script: 'dist/worker.js',
      instances: process.env.WORKER_INSTANCES || 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: process.env.WORKER_MAX_MEMORY_RESTART || '1G',
      kill_timeout: Number(process.env.WORKER_KILL_TIMEOUT_MS || 60000),
      env: {
        NODE_ENV: process.env.NODE_ENV || 'production',
        JOB_SYSTEM: 'mongodb',
        JOB_MEDIA_CONCURRENCY: process.env.JOB_MEDIA_CONCURRENCY || '1',
        JOB_ANALYTICS_CONCURRENCY: process.env.JOB_ANALYTICS_CONCURRENCY || '5',
        JOB_NOTIFICATION_CONCURRENCY: process.env.JOB_NOTIFICATION_CONCURRENCY || '20',
        JOB_CLEANUP_CONCURRENCY: process.env.JOB_CLEANUP_CONCURRENCY || '3',
      },
    },
  ],
};
