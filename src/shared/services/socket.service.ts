import { Server } from 'socket.io';

export class SocketService {
  private static instance: Server;

  static setIO(io: Server) {
    this.instance = io;
  }

  static getIO(): Server {
    if (!this.instance) {
      throw new Error('Socket.io not initialized');
    }
    return this.instance;
  }

  static emitToUser(userId: string, event: string, data: any) {
    if (this.instance) {
      this.instance.to(userId).emit(event, data);
    }
  }

  static emitToAll(event: string, data: any) {
    if (this.instance) {
      this.instance.emit(event, data);
    }
  }
}
