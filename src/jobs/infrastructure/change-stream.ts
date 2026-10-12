import type { ChangeStream, ChangeStreamDocument, ResumeToken } from 'mongodb';
import { JobType } from '../constants/job-types';
import { JobModel } from '../models/job.model';
import { JobRecord } from '../types/job.types';
import logger from '../../shared/logger';

type OnWake = () => void;

export class MongoJobChangeStream {
  private stream: ChangeStream<JobRecord> | null = null;
  private resumeToken: ResumeToken | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly name: string,
    private readonly types: readonly JobType[],
    private readonly onWake: OnWake
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    await this.open();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.stream) {
      await this.stream.close();
      this.stream = null;
    }
  }

  private async open(): Promise<void> {
    if (this.stopped) return;

    try {
      const pipeline = [
        {
          $match: {
            operationType: 'insert',
            'fullDocument.type': { $in: [...this.types] },
          },
        },
      ];
      const options: Record<string, unknown> = { fullDocument: 'updateLookup' };
      if (this.resumeToken) {
        options.resumeAfter = this.resumeToken;
      }

      this.stream = JobModel.watch(pipeline, options) as unknown as ChangeStream<JobRecord>;
      this.stream.on('change', (change: ChangeStreamDocument<JobRecord>) => {
        this.resumeToken = change._id;
        this.onWake();
      });
      this.stream.on('error', (error) => {
        logger.warn(`[jobs:${this.name}] MongoDB Change Stream error:`, error);
        this.scheduleReconnect();
      });
      this.stream.on('close', () => {
        if (!this.stopped) {
          logger.warn(`[jobs:${this.name}] MongoDB Change Stream closed; reconnecting`);
          this.scheduleReconnect();
        }
      });
      logger.info(`[jobs:${this.name}] MongoDB Change Stream opened`);
    } catch (error) {
      logger.warn(`[jobs:${this.name}] MongoDB Change Stream could not open; polling will continue:`, error);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open().catch((error) => {
        logger.warn(`[jobs:${this.name}] MongoDB Change Stream reconnect failed:`, error);
        this.scheduleReconnect();
      });
    }, 5000);
    this.reconnectTimer.unref();
  }
}
