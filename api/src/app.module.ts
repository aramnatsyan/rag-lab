import { Module } from '@nestjs/common';
import { DbService } from './db.service.js';
import { OllamaService } from './ollama.service.js';
import { IngestService } from './ingest.service.js';
import { RagService } from './rag.service.js';
import { RagController } from './rag.controller.js';

@Module({
  controllers: [RagController],
  providers: [DbService, OllamaService, IngestService, RagService],
})
export class AppModule {}
