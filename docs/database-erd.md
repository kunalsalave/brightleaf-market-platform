# Brightleaf Market Database ERD

Phase 11 adds source-report relationships through migration 004. Migrations 001–004 are applied in the local `brightleaf_dev` database. The diagram below this note includes the summary entities as well as the pre-existing transaction relationships.

The first diagram shows the implemented foundation tables, TLOG persistence tables, and derived transaction calculation tables from migrations 001–003. Migration 004 summary entities are shown in the separate diagram below. All four migrations are applied to local `brightleaf_dev`. The remaining business-module tables in [database-schema-design.md](database-schema-design.md) are design proposals only. The diagram intentionally includes no item master because none is present in the current schema.

`transaction_observation` represents each physical parsed transaction occurrence. `(raw_store_id, source_seq)` is deliberately non-unique so repeated and conflicting payloads remain auditable. Money and quantities use PostgreSQL `NUMERIC`, not floating point. TLOG event timestamps are stored as local `TIMESTAMP WITHOUT TIME ZONE` because no offset is supplied.

```mermaid
erDiagram
    STORE ||--o{ SOURCE_ARTIFACT : resolves
    STORE ||--o{ DEVICE : contains
    STORE ||--o{ STAFF : employs
    SOURCE_ARTIFACT ||--o{ DEVICE : provenance
    SOURCE_ARTIFACT ||--o{ STAFF : provenance
    SOURCE_ARTIFACT ||--o{ TRANSACTION_OBSERVATION : contains
    STORE o|--o{ TRANSACTION_OBSERVATION : resolves
    DEVICE o|--o{ TRANSACTION_OBSERVATION : resolves
    STAFF o|--o{ TRANSACTION_OBSERVATION : resolves
    BUSINESS_ACCOUNT o|--o{ TRANSACTION_TENDER : resolves
    TRANSACTION_OBSERVATION ||--o{ TRANSACTION_LINE : has
    TRANSACTION_OBSERVATION ||--o{ TRANSACTION_TAX : reports
    TRANSACTION_OBSERVATION ||--o{ TRANSACTION_TENDER : paid_by
    TRANSACTION_OBSERVATION ||--o{ GIFT_CARD_LOAD : loads
    TRANSACTION_OBSERVATION ||--o| CASH_DROP_DETAIL : records
    SOURCE_ARTIFACT ||--o{ TRANSACTION_IMPORT_ISSUE : reports
    TRANSACTION_OBSERVATION ||--o{ TRANSACTION_CALCULATION : calculated_as
    TRANSACTION_CALCULATION ||--o{ TRANSACTION_TAX_CALCULATION : groups
    TRANSACTION_CALCULATION ||--o{ TRANSACTION_CALCULATION_ISSUE : explains

    STORE {
        varchar store_id PK
        text name
        text address
        text city
        text state
        text timezone_name
    }
    SOURCE_ARTIFACT {
        bigint artifact_id PK
        text relative_path
        text file_name
        text category
        text format
        text raw_store_id
        varchar resolved_store_id FK
        date business_date
        bigint batch_seq
        bytea sha256
        bigint byte_length
        text parse_status
        text parse_error
    }
    DEVICE {
        varchar store_id PK,FK
        varchar device_id PK
        text device_type
        text display_name
        bigint source_artifact_id FK
    }
    STAFF {
        varchar store_id PK,FK
        varchar staff_id PK
        text display_name
        text role
        bigint source_artifact_id FK
    }
    BUSINESS_ACCOUNT {
        varchar account_id PK
        varchar home_store_id FK
        text name
    }
    TRANSACTION_OBSERVATION {
        bigint observation_id PK
        bigint artifact_id FK
        text record_locator
        text raw_store_id
        varchar resolved_store_id FK
        bigint source_seq
        text event_type
        text event_status
        date business_date
        text raw_device_id
        varchar resolved_device_id FK
        text raw_staff_id
        varchar resolved_staff_id FK
        text shift_no
        timestamp started_at_local
        timestamp ended_at_local
        bigint original_source_seq
        numeric net_amount
        numeric tax_amount
        numeric gift_card_load_amount
        numeric total_amount
        text duplicate_status
        bytea payload_sha256
        jsonb source_payload
    }
    TRANSACTION_LINE {
        bigint observation_id PK,FK
        integer line_no PK
        text item_code
        text variant
        text description
        text department_code
        numeric quantity
        numeric unit_price
        numeric line_amount
        text tax_group_code
        text line_status
        jsonb source_payload
    }
    TRANSACTION_TAX {
        bigint observation_id PK,FK
        text tax_group_code PK
        numeric taxable_amount
        numeric tax_amount
        jsonb source_payload
    }
    TRANSACTION_TENDER {
        bigint observation_id PK,FK
        smallint tender_no PK
        text tender_type
        numeric amount
        text raw_account_id
        varchar resolved_account_id FK
        jsonb source_payload
    }
    GIFT_CARD_LOAD {
        bigint observation_id PK,FK
        smallint load_no PK
        text action
        text card_last4
        numeric amount
        jsonb source_payload
    }
    CASH_DROP_DETAIL {
        bigint observation_id PK,FK
        numeric amount
        text drop_status
        text envelope
        jsonb source_payload
    }
    TRANSACTION_IMPORT_ISSUE {
        bigint issue_id PK
        bigint artifact_id FK
        text record_locator
        text issue_type
        text raw_store_id
        text raw_source_seq
        text reason
        bytea payload_sha256
        jsonb source_payload
    }
    TRANSACTION_CALCULATION {
        bigint calculation_id PK
        bigint observation_id FK
        text calculation_version
        text calculation_status
        boolean included_in_sales
        numeric net_sales
        numeric tax_total
        numeric gift_card_load_total
        numeric grand_total
        numeric tender_total
        numeric tender_difference
        timestamptz calculated_at
    }
    TRANSACTION_TAX_CALCULATION {
        bigint calculation_id PK,FK
        text tax_group_code PK
        numeric taxable_base
        numeric tax_rate
        numeric calculated_tax
        numeric reported_taxable_amount
        numeric reported_tax_amount
        numeric tax_difference
    }
    TRANSACTION_CALCULATION_ISSUE {
        bigint issue_id PK
        bigint calculation_id FK
        text issue_code
        text issue_key
        text severity
        text message
        timestamptz created_at
    }
```

Migration 003 is the schema source of truth for the three calculation tables; the diagram abbreviates fields that are not central to the relationships. The database contains 1,876 calculations, 2,635 tax-group rows, and 77 issues. It has 1,799 `CALCULATED`, 20 `NEEDS_REVIEW`, 10 `EXCLUDED_CANCELLED`, 43 `EXCLUDED_NON_SALE`, 4 `EXCLUDED_IDENTICAL_REPLAY`, and 0 `EXCLUDED_CONFLICT` results.

The database currently contains 1,876 transaction observations linked to the 60 imported TLOG artifacts. Four repeated BL01 sequence groups (101023–101026) have two source occurrences each and one distinct payload hash per group in the actual files inspected. Earlier Phase 02 prose described sequence 101026 as conflicting; direct XML reinspection for this implementation found its repeated payloads identical, as were the other three groups. The data discrepancy remains documented for review.


## SHIFT/EOD persistence relationships (migration 004)

The eight summary tables retain the source-reported hub values. Child ordinals preserve repeated entries in the input, and raw business-account IDs remain available when no master row resolves. These are observations only; the diagram does not imply reconciliation calculations.

```mermaid
erDiagram
    SOURCE_ARTIFACT ||--o| SHIFT_REPORT_OBSERVATION : contains
    STORE o|--o{ SHIFT_REPORT_OBSERVATION : resolves
    DEVICE o|--o{ SHIFT_REPORT_OBSERVATION : optionally_resolves
    STAFF o|--o{ SHIFT_REPORT_OBSERVATION : optionally_resolves
    SHIFT_REPORT_OBSERVATION ||--o{ SHIFT_TENDER_TOTAL : reports
    SHIFT_REPORT_OBSERVATION ||--o{ SHIFT_ACCOUNT_CHARGE : reports
    BUSINESS_ACCOUNT o|--o{ SHIFT_ACCOUNT_CHARGE : optionally_resolves
    SOURCE_ARTIFACT ||--o| EOD_REPORT_OBSERVATION : contains
    STORE o|--o{ EOD_REPORT_OBSERVATION : resolves
    EOD_REPORT_OBSERVATION ||--o{ EOD_DEPARTMENT_TOTAL : reports
    EOD_REPORT_OBSERVATION ||--o{ EOD_TAX_TOTAL : reports
    EOD_REPORT_OBSERVATION ||--o{ EOD_TENDER_TOTAL : reports
    EOD_REPORT_OBSERVATION ||--o{ EOD_ACCOUNT_CHARGE : reports
    BUSINESS_ACCOUNT o|--o{ EOD_ACCOUNT_CHARGE : optionally_resolves

    SHIFT_REPORT_OBSERVATION {
        bigint shift_report_id PK
        bigint artifact_id FK
        text raw_store_id
        varchar resolved_store_id FK
        text raw_device_id
        text raw_staff_id
        date business_date
        text shift_no
        numeric opening_float
        numeric counted_cash
        numeric cash_drop_amount
        text observation_state
        bytea payload_sha256
        jsonb source_payload
    }
    SHIFT_TENDER_TOTAL {
        bigint shift_report_id PK,FK
        smallint payment_no PK
        text tender_type
        numeric amount
    }
    SHIFT_ACCOUNT_CHARGE {
        bigint shift_report_id PK,FK
        smallint charge_no PK
        text raw_account_id
        varchar resolved_account_id FK
        numeric amount
    }
    EOD_REPORT_OBSERVATION {
        bigint eod_report_id PK
        bigint artifact_id FK
        text raw_store_id
        varchar resolved_store_id FK
        date business_date
        bigint transaction_count
        numeric net_sales
        numeric tax_total
        numeric gift_card_load_total
        numeric grand_total
        text observation_state
        bytea payload_sha256
        jsonb source_payload
    }
    EOD_DEPARTMENT_TOTAL {
        bigint eod_report_id PK,FK
        smallint department_no PK
        text department_code
        numeric quantity
        numeric amount
    }
    EOD_TAX_TOTAL {
        bigint eod_report_id PK,FK
        smallint tax_no PK
        text tax_group_code
        numeric taxable_amount
        numeric tax_amount
    }
    EOD_TENDER_TOTAL {
        bigint eod_report_id PK,FK
        smallint payment_no PK
        text tender_type
        numeric amount
    }
    EOD_ACCOUNT_CHARGE {
        bigint eod_report_id PK,FK
        smallint charge_no PK
        text raw_account_id
        varchar resolved_account_id FK
        numeric amount
    }
```
