import {resolveBookingConcurrencyTestDatabaseUrl} from './booking-concurrency-test-db';
/** Share the same loopback/private-socket validation for destructive test databases. */
export function resolveBookingIntegrationTestDatabaseUrl(env: Readonly<Record<string,string|undefined>>): string | undefined {
  try{return resolveBookingConcurrencyTestDatabaseUrl({...env,BOOKING_CONCURRENCY_TEST_DATABASE_URL:env.BOOKING_INTEGRATION_TEST_DATABASE_URL});}
  catch(error){throw new Error(error instanceof Error?error.message.replace('booking concurrency','booking integration'):'Unsafe booking integration test database URL');}
}
