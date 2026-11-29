import type { TransactionCalculationReadRepository } from "./transaction-calculation.repository.ts";

export class TransactionCalculationReadService {
  private readonly repository: TransactionCalculationReadRepository;
  constructor(repository: TransactionCalculationReadRepository) { this.repository = repository; }

  async findByObservationId(observationId: string) {
    return this.repository.findByObservationId(observationId);
  }
}
