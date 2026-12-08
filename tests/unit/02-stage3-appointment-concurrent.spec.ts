import { resolveEnv, type ResolvedEnv } from '../../config/env';
import { test, expect } from '../../fixtures/testFixtures';
import { AppointmentPage } from '../../pages/AppointmentPage';
import { ReportsPage } from '../../pages/ReportsPage';

function buildUnitEnv(): ResolvedEnv {
  return resolveEnv('dev');
}

test.describe('@stage3 Stage 3: Direct New Appointment & Concurrent Slot Contract', () => {
  test('[Stage3][Appointment] computes Today start slot without reading or cancelling Calendar events', async ({
    page,
  }) => {
    const localEnv = buildUnitEnv();
    const appt = new AppointmentPage(page, localEnv);

    expect(appt.getCurrentStartTimeSlot(new Date(2026, 11, 4, 14, 5))).toBe('2:15 PM');
    expect(appt.getCurrentStartTimeSlot(new Date(2026, 11, 4, 21, 45))).toBe('9:45 PM');
    expect(appt.getCurrentStartTimeSlot(new Date(2026, 11, 4, 22, 30))).toBe('9:45 PM');
    expect(appt.getCurrentStartTimeSlot(new Date(2026, 11, 4, 23, 55))).toBe('9:45 PM');
  });

  test('[Stage3][Appointment] opens New Appointment directly without clicking existing cards, selects (Booked) staff, and opens new card over same-time saleBar', async ({
    page,
  }) => {
    const localEnv = buildUnitEnv();
    const appt = new AppointmentPage(page, localEnv);

    await page.setContent(`
      <!doctype html>
      <html>
        <head>
          <style>
            .hidden { display: none !important; }
            .modal { display: none; }
            .modal.in { display: block; }
            .dropdown-menu { display: none; }
            .bootstrap-select.open .dropdown-menu { display: block; }
          </style>
        </head>
        <body>
          <div id="toolbar">
            <button id="newAddButton" type="button"><i class="fa-plus-circle">+</i></button>
            <div class="newAddButtonDropdowns hidden">
              <button id="newBooking" type="button">New Appointment</button>
              <button id="blockTime" type="button">New Block Time</button>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th class="fc-resource-cell">Rita</th>
                <th class="fc-resource-cell">John</th>
              </tr>
            </thead>
          </table>

          <div id="calendar-events">
            <div class="fc-event saleBar" id="ev-old-paid">9:45 PM - 10:15 PM VINOTH S ROOM 1 Hair Cut (30 mins)</div>
            <div class="fc-event newBar" id="ev-old-unpaid">9:45 PM - 10:15 PM VINOTH S ROOM 1 Hair Cut (30 mins)</div>
          </div>

          <div id="addCalenderNew" class="modal">
            <h4 class="modal-title">New Appointment</h4>
            <input class="mio-client-input__input-field" type="text" />
            <input id="booking-date" type="text" value="04 Dec, 2026" />
            <input id="start_time" type="text" value="09:00 AM" />
            <button type="button" ng-click="open('service-tab')">Service</button>
            <button type="button" ng-click="open('package-tab')">Package</button>
            <div>Choose a Service, Package, or Purchased Package to continue booking.</div>
            <button type="button" ng-click="createAppointment()">Save</button>
          </div>

          <div id="add_service-package" class="modal">
            <h4 class="modal-title">New Appointment</h4>
            <input class="mio-add-service__search-input" type="text" />
            <input id="start_time" type="text" value="09:00 AM" />
            <div class="mio-service-row-item">
              <span class="mio-service-name-text">Hair Cut</span>
              <span class="mio-service-duration-text">30 mins</span>
              <span>120</span>
              <button type="button" id="add-haircut">Add</button>
            </div>
            <div id="service-cards"></div>
            <button type="button" id="btn-create-appointment">Proceed Appointment</button>
          </div>

          <div id="confirm-multi-modal" class="modal">
            <h4 class="modal-title">Confirm Multiple Booking</h4>
            <p>The selected staff or resource already has another booking during this time slot. Do you want to continue with multiple booking?</p>
            <button type="button" id="cancel-multi">Cancel</button>
            <button type="button" id="confirm-multi">Confirm Multiple Booking</button>
          </div>

          <div id="modal-calendar1" class="modal">
            <h4 class="modal-title">Vinoth S (+91 9940810382)</h4>
            <ul class="appoint-details">
              <li><span class="name">Service Name</span><span id="modalservice">Hair Cut</span></li>
              <li><span class="name">Stylist</span><span>Rita</span></li>
              <li><span class="name">Payment Status</span><span>Not-Paid</span></li>
            </ul>
            <button type="button">Edit</button>
            <button type="button">Raise Sale</button>
            <button type="button">Freeze</button>
            <button type="button">Cancel Appointment</button>
            <button type="button">Print</button>
            <button type="button" class="modal-close">Close</button>
          </div>

          <script>
            window.__existingCardClicks = [];
            window.__cancelClicks = 0;
            window.__selectedResourceText = '';
            window.__confirmedMultipleBooking = false;

            function attachFcData(el, appointid, id, status) {
              el.__fcData = { fcSeg: { event: { id: id, appointid: appointid, status: status } } };
            }
            window.jQuery = function (el) {
              return { data: function () { return el.__fcData || {}; } };
            };

            attachFcData(document.getElementById('ev-old-paid'), 'apt-old-paid', 'seg-old-paid', 4);
            attachFcData(document.getElementById('ev-old-unpaid'), 'apt-old-unpaid', 'seg-old-unpaid', 0);

            document.querySelectorAll('.fc-event').forEach(function (el) {
              el.addEventListener('click', function () {
                window.__existingCardClicks.push(el.id);
                document.getElementById('modal-calendar1').classList.add('in');
              });
            });

            document.getElementById('newAddButton').addEventListener('click', function () {
              document.querySelector('.newAddButtonDropdowns').classList.remove('hidden');
            });

            document.getElementById('newBooking').addEventListener('click', function () {
              document.querySelector('.newAddButtonDropdowns').classList.add('hidden');
              document.getElementById('addCalenderNew').classList.add('in');
            });

            document.querySelector('[ng-click*="service-tab"]').addEventListener('click', function () {
              document.getElementById('add_service-package').classList.add('in');
            });

            document.getElementById('add-haircut').addEventListener('click', function () {
              var row = document.querySelector('.mio-service-row-item');
              row.insertAdjacentHTML('beforeend', '<button type="button">+</button><button type="button">-</button>');
              document.getElementById('service-cards').innerHTML =
                '<div class="bootstrap-select">' +
                  '<select id="service_staff_0"><option value="r1">Rita (Booked)</option></select>' +
                  '<button type="button" class="dropdown-toggle">Select Staff</button>' +
                  '<ul class="dropdown-menu"><li><a><span class="mio-sb-name">Rita (Booked)</span></a></li></ul>' +
                '</div>' +
                '<div class="bootstrap-select">' +
                  '<select id="service_resource_0"><option value="rm1">Room 1</option></select>' +
                  '<button type="button" class="dropdown-toggle">Select Resource</button>' +
                  '<ul class="dropdown-menu"><li><a><span class="mio-sb-name">Room 1</span><span class="mio-sb-tag booked">Booked</span></a></li></ul>' +
                '</div>' +
                '<div>9:45 PM - 10:15 PM</div>';
              document.querySelectorAll('#service-cards .dropdown-toggle').forEach(function (btn) {
                btn.addEventListener('click', function () {
                  btn.parentElement.classList.toggle('open');
                });
              });
              document.querySelectorAll('#service-cards .dropdown-menu a').forEach(function (opt) {
                opt.addEventListener('click', function () {
                  var box = opt.closest('.bootstrap-select');
                  box.classList.remove('open');
                  if (box.querySelector('#service_resource_0')) {
                    window.__selectedResourceText = opt.textContent.trim();
                  }
                });
              });
            });

            document.getElementById('btn-create-appointment').addEventListener('click', function () {
              document.getElementById('confirm-multi-modal').classList.add('in');
            });

            document.getElementById('confirm-multi').addEventListener('click', function () {
              window.__confirmedMultipleBooking = true;
              document.getElementById('confirm-multi-modal').classList.remove('in');
              document.getElementById('add_service-package').classList.remove('in');
              var modal = document.getElementById('addCalenderNew');
              modal.insertAdjacentHTML('beforeend', '<div>Appointment Summary Item Total : ₹ 120 Tax : ₹ 12 Checkout - ₹ 132</div>');
            });

            document.querySelector('[ng-click*="createAppointment"]').addEventListener('click', function () {
              document.getElementById('addCalenderNew').classList.remove('in');
              var toast = document.createElement('div');
              toast.setAttribute('data-notify', 'container');
              toast.className = 'alert-success';
              toast.textContent = 'Appointment created successfully';
              document.body.appendChild(toast);

              var ev = document.createElement('div');
              ev.className = 'fc-event newBar';
              ev.id = 'ev-new-created';
              ev.textContent = '9:45 PM - 10:15 PM VINOTH S ROOM 1 Hair Cut (30 mins)';
              attachFcData(ev, 'apt-new-created', 'seg-new-created', 0);
              ev.addEventListener('click', function () {
                window.__existingCardClicks.push(ev.id);
                document.getElementById('modal-calendar1').classList.add('in');
              });
              // Insert BEFORE an older saleBar at the end to verify .last() alone would have failed if saleBar wasn't excluded.
              document.getElementById('calendar-events').insertBefore(
                ev,
                document.getElementById('ev-old-unpaid')
              );
              document.getElementById('calendar-events').appendChild(
                document.getElementById('ev-old-paid')
              );
            });
          </script>
        </body>
      </html>
    `);

    await appt.openNewAppointment();
    expect(await page.evaluate(() => (window as unknown as { __existingCardClicks: string[] }).__existingCardClicks)).toEqual([]);

    await appt.openServiceCatalog();
    await appt.addService('Hair Cut');
    const assigned = await appt.assignServiceStaffAndResource(0, 'Rita', 'Room 1');
    expect(assigned.selectedOptionText).toContain('Rita');
    expect(await page.evaluate(() => (window as unknown as { __selectedResourceText: string }).__selectedResourceText)).toContain('Room 1');

    const totals = await appt.proceedToAppointmentSummary();
    expect(totals.checkoutTotal).toBe(132);
    expect(await page.evaluate(() => (window as unknown as { __confirmedMultipleBooking: boolean }).__confirmedMultipleBooking)).toBe(true);

    const toast = await appt.saveNewAppointment();
    expect(toast).toContain('Appointment created successfully');
    expect(appt.lastCreatedAppointmentId).toBe('apt-new-created');

    await appt.openCalendarEventPopup({
      clientName: 'Vinoth S',
      serviceName: 'Hair Cut',
      timeSlot: '9:45 PM - 10:15 PM',
      appointmentId: appt.lastCreatedAppointmentId,
    });

    const clicks = await page.evaluate(
      () => (window as unknown as { __existingCardClicks: string[] }).__existingCardClicks
    );
    expect(clicks).toEqual(['ev-new-created']);
  });

  test('[Stage3][ServiceList] sorts newest non-cancelled row first when multiple appointments share the same Start Date', async ({
    page,
  }) => {
    const localEnv = buildUnitEnv();
    const reports = new ReportsPage(page, localEnv);

    await page.setContent(`
      <table class="sortLabel">
        <thead>
          <tr>
            <th>Ref #</th>
            <th>Customer</th>
            <th>Service</th>
            <th>Created Date</th>
            <th>Start Date</th>
            <th>End Date</th>
            <th>Duration</th>
            <th>Staff</th>
            <th>Price</th>
            <th>Status</th>
            <th>Paid Status</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>OLDPAID1</td>
            <td>Vinoth +91 9940810382</td>
            <td>Hair Cut</td>
            <td>04 Dec 2026, 09:00 PM</td>
            <td>04 Dec 2026, 09:45 PM</td>
            <td>04 Dec 2026, 10:15 PM</td>
            <td>30 mins</td>
            <td>Rita</td>
            <td>120.00</td>
            <td>Completed</td>
            <td>Full-paid</td>
          </tr>
          <tr>
            <td>OLDCANC1</td>
            <td>Vinoth +91 9940810382</td>
            <td>Hair Cut</td>
            <td>04 Dec 2026, 10:30 PM</td>
            <td>04 Dec 2026, 09:45 PM</td>
            <td>04 Dec 2026, 10:15 PM</td>
            <td>30 mins</td>
            <td>Rita</td>
            <td>120.00</td>
            <td>Cancelled</td>
            <td>Unpaid</td>
          </tr>
          <tr>
            <td>NEWUNPD1</td>
            <td>Vinoth +91 9940810382</td>
            <td>Hair Cut</td>
            <td>04 Dec 2026, 10:25 PM</td>
            <td>04 Dec 2026, 09:45 PM</td>
            <td>04 Dec 2026, 10:15 PM</td>
            <td>30 mins</td>
            <td>Rita</td>
            <td>120.00</td>
            <td>New</td>
            <td>Unpaid</td>
          </tr>
        </tbody>
      </table>
    `);

    const rows = await reports.findServiceRows({
      customerMobile: '9940810382',
      serviceName: 'Hair Cut',
      staffName: 'Rita',
      startTime: '9:45 PM',
      excludeCancelled: true,
    });

    expect(rows).toHaveLength(2);
    expect(rows[0].refNo).toBe('NEWUNPD1');
    expect(rows[0].status).toBe('New');
    expect(rows[0].paidStatus).toBe('Unpaid');
  });
});
