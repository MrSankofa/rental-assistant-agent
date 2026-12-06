import { Injectable, inject } from '@angular/core';
import {
  HttpClient,
  HttpErrorResponse
} from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import {
  Dashboard,
  EditableContact,
  EditableInquiry,
  Offering,
  ArchiveInspection,
  ArchivedProspect
} from './models';

@Injectable({ providedIn: 'root' })
export class CrmApi {
  private readonly http = inject(HttpClient);

  get<T>(url: string): Promise<T> {
    return firstValueFrom(this.http.get<T>(url));
  }

  post<T>(
    url: string,
    body: unknown
  ): Promise<T> {
    return firstValueFrom(
      this.http.post<T>(url, body)
    );
  }

  prospectUrl(id: string): string {
    if (!/^e_[a-f0-9]{40}$/.test(id)) {
      throw new Error('Invalid inquiry reference');
    }

    return '/api/staff/prospects/by-engagement/' + id;
  }

  dashboard() {
    return this.get<Dashboard>('/api/staff/dashboard');
  }

  contact(id: string) {
    return this.get<EditableContact>(
      this.prospectUrl(id)
    );
  }

  inquiry(id: string) {
    return this.get<EditableInquiry>(
      this.prospectUrl(id) + '/edit'
    );
  }

  inventory() {
    return this.get<{ offerings: Offering[] }>(
      '/api/staff/rental-inventory'
    );
  }

  archiveInspection(id: string) {
    return this.get<ArchiveInspection>(
      this.prospectUrl(id) + '/archive'
    );
  }

  archived() {
    return this.get<{ records: ArchivedProspect[] }>(
      '/api/staff/prospects/archived'
    );
  }

  errorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      return error.error?.error
        || 'Request failed: ' + error.status;
    }

    return error instanceof Error
      ? error.message
      : 'The operation could not be completed.';
  }
}
