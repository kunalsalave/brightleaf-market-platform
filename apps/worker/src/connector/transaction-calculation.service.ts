import {
  calculateTransaction,
  TRANSACTION_CALCULATION_VERSION,
  type TransactionCalculationInput,
  type TransactionCalculationResult,
} from "@brightleaf/shared";

export interface TransactionCalculationUnitOfWork {
  loadTransactions(filter?: { artifactIds?: string[]; missingVersion?: string }): Promise<TransactionCalculationInput[]>;
  saveCalculations(version: string, results: TransactionCalculationResult[], overwriteExisting?: boolean): Promise<void>;
}

export interface TransactionCalculationRepositoryPort {
  withTransaction<T>(operation: (transaction: TransactionCalculationUnitOfWork) => Promise<T>): Promise<T>;
}

export interface TransactionCalculationReport {
  calculationVersion: string;
  observations: number;
  calculated: number;
  needsReview: number;
  excludedCancelled: number;
  excludedNonSale: number;
  excludedIdenticalReplay: number;
  excludedConflicts: number;
  issues: number;
}

export class TransactionCalculationService {
  private readonly repository: TransactionCalculationRepositoryPort;
  constructor(repository: TransactionCalculationRepositoryPort) { this.repository = repository; }

  async recalculateAll(): Promise<TransactionCalculationReport> {
    return this.repository.withTransaction(async (transaction) => {
      const inputs = await transaction.loadTransactions();
      const results = inputs.map(calculateTransaction);
      await transaction.saveCalculations(TRANSACTION_CALCULATION_VERSION, results);
      const count = (status: TransactionCalculationResult["calculationStatus"]) => results.filter((result) => result.calculationStatus === status).length;
      return {
        calculationVersion: TRANSACTION_CALCULATION_VERSION,
        observations: results.length,
        calculated: count("CALCULATED"),
        needsReview: count("NEEDS_REVIEW"),
        excludedCancelled: count("EXCLUDED_CANCELLED"),
        excludedNonSale: count("EXCLUDED_NON_SALE"),
        excludedIdenticalReplay: count("EXCLUDED_IDENTICAL_REPLAY"),
        excludedConflicts: count("EXCLUDED_CONFLICT"),
        issues: results.reduce((total, result) => total + result.issues.length, 0),
      };
    });
  }

  async calculateUncalculatedForArtifacts(artifactIds: string[]): Promise<TransactionCalculationReport> {
    return this.repository.withTransaction(async (transaction) => {
      if (artifactIds.length === 0) return this.createReport([]);
      const inputs = await transaction.loadTransactions({ artifactIds, missingVersion: TRANSACTION_CALCULATION_VERSION });
      const results = inputs.map(calculateTransaction);
      await transaction.saveCalculations(TRANSACTION_CALCULATION_VERSION, results, false);
      return this.createReport(results);
    });
  }

  private createReport(results: TransactionCalculationResult[]): TransactionCalculationReport {
    const count = (status: TransactionCalculationResult["calculationStatus"]) => results.filter((result) => result.calculationStatus === status).length;
    return {
      calculationVersion: TRANSACTION_CALCULATION_VERSION,
      observations: results.length,
      calculated: count("CALCULATED"),
      needsReview: count("NEEDS_REVIEW"),
      excludedCancelled: count("EXCLUDED_CANCELLED"),
      excludedNonSale: count("EXCLUDED_NON_SALE"),
      excludedIdenticalReplay: count("EXCLUDED_IDENTICAL_REPLAY"),
      excludedConflicts: count("EXCLUDED_CONFLICT"),
      issues: results.reduce((total, result) => total + result.issues.length, 0),
    };
  }
}
